import { describe, it, expect, vi, beforeEach } from 'vitest';

// A fake supabase client: every builder method is recorded and chainable, and the builder
// is thenable so `await`ing it yields a PostgREST-shaped response we control.
const h = vi.hoisted(() => ({ state: { rows: [], error: null, calls: [] } }));

vi.mock('./supabase', () => {
  const builder = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (resolve) => resolve({ data: h.state.rows, error: h.state.error });
      }
      if (typeof prop === 'symbol') return undefined;
      return (...args) => { h.state.calls.push({ method: prop, args }); return builder; };
    },
  });
  return {
    supabase: {
      from: (...args) => { h.state.calls.push({ method: 'from', args }); return builder; },
    },
  };
});

const { contactStillMatches, fetchDedupIndex, fetchDuplicateCandidates, upsertContact, ContactConflictError,
  isNewerVersion } = await import('./contacts');

const reset = (rows = [], error = null) => { h.state.rows = rows; h.state.error = error; h.state.calls = []; };
const methodArgs = (name) => h.state.calls.filter(c => c.method === name).map(c => c.args);

beforeEach(() => reset());

// contactStillMatches is what replaced contactMatchesFilters — the hand-maintained JS copy
// of every filter predicate. Its whole value is that it asks the SAME query the list was
// built from, so these tests pin that it really does go through applyContactFilters rather
// than growing its own notion of what "matches" means.
describe('contactStillMatches', () => {
  it('is true when the filtered query still returns the row', async () => {
    reset([{ id: 42 }]);
    await expect(contactStillMatches(42, 'client-1', { phone: 'has' })).resolves.toBe(true);
  });

  it('is false when the row has dropped out of the filter', async () => {
    reset([]);
    await expect(contactStillMatches(42, 'client-1', { phone: 'has' })).resolves.toBe(false);
  });

  it('scopes the probe to the one contact within its client', async () => {
    reset([{ id: 42 }]);
    await contactStillMatches(42, 'client-1', {});
    expect(h.state.calls[0]).toEqual({ method: 'from', args: ['property_crm_contacts'] });
    expect(methodArgs('eq')).toEqual([['client_id', 'client-1'], ['id', 42]]);
    expect(methodArgs('limit')).toEqual([[1]]);
    // Only the id is needed — never drag the full row back for a yes/no question.
    expect(methodArgs('select')).toEqual([['id', {}]]);
  });

  it('routes the active filters through applyContactFilters', async () => {
    reset([{ id: 42 }]);
    await contactStillMatches(42, 'client-1', {
      statuses: ['Contacted'], counties: ['Greenville'], phone: 'has', activity: 'note_never',
    });
    // The exact operators applyContactFilters emits for these facets — if the drift check
    // ever stopped sharing that function, these disappear.
    expect(methodArgs('in')).toEqual([['status', ['Contacted']], ['county', ['Greenville']]]);
    expect(methodArgs('eq')).toContainEqual(['has_good_phone', true]);
    expect(methodArgs('is')).toEqual([['last_note_at', null]]);
  });

  it('throws on a query error so the caller can leave the row alone', async () => {
    reset([], { message: 'boom' });
    await expect(contactStillMatches(42, 'client-1', {})).rejects.toEqual({ message: 'boom' });
  });
});

// Regression guard for a live bug: both dedup callsites scanned AppContext's `contacts`,
// which holds ONE PAGE of the list. A CSV import therefore compared each row against ~50
// contacts and inserted the rest as duplicates, and address matching never worked at all
// because property_addresses isn't in LIST_FIELDS. Dedup now fetches its own corpus.
describe('dedup corpus', () => {
  it('fetchDedupIndex selects the matching keys, including property_addresses', async () => {
    reset([{ id: 1, first_name: 'Ada', last_name: 'Lovelace', county: 'Greenville' }]);
    const rows = await fetchDedupIndex('client-1');

    const fields = methodArgs('select')[0][0];
    // property_addresses is the one whose absence silently disabled address matching.
    for (const f of ['id', 'first_name', 'last_name', 'county', 'tax_map_ids', 'property_addresses', 'phones']) {
      expect(fields).toContain(f);
    }
    expect(methodArgs('eq')).toEqual([['client_id', 'client-1']]);
    // Paged, not capped at PAGE_SIZE — the whole point is that it isn't one page.
    expect(methodArgs('range')).toEqual([[0, 999]]);
    // Returned app-shaped so it can feed buildLookupMaps directly.
    expect(rows[0].firstName).toBe('Ada');
  });

  it('fetchDuplicateCandidates probes name, tax map id and address together', async () => {
    reset([]);
    await fetchDuplicateCandidates('client-1', {
      firstName: 'Ada', lastName: 'Lovelace',
      taxMapIds: ['0123-45'], propertyAddresses: ['12 Oak St'],
    });
    const expr = methodArgs('or')[0][0];
    // By surname alone: findAddDuplicates decides whether the first names match (Matt / Matthew).
    expect(expr).toContain('and(kind.eq.person,last_name.ilike.%lovelace%)');
    expect(expr).toContain('tax_map_ids.cs.["0123-45"]');
    expect(expr).toContain('property_addresses.cs.["12 Oak St"]');
    expect(methodArgs('eq')).toEqual([['client_id', 'client-1']]);
  });

  it('fetchDuplicateCandidates probes email on its own', async () => {
    reset([]);
    await fetchDuplicateCandidates('client-1', { firstName: 'Ada', email: ' ada@example.com ' });
    expect(methodArgs('or')[0][0]).toBe('email.ilike.ada@example.com');
  });

  it('fetchDuplicateCandidates makes no query when there is nothing to match on', async () => {
    reset([]);
    await expect(fetchDuplicateCandidates('client-1', { firstName: 'Ada' })).resolves.toEqual([]);
    expect(h.state.calls).toEqual([]);
  });

  it('fetchDuplicateCandidates strips PostgREST metacharacters from user input', async () => {
    reset([]);
    await fetchDuplicateCandidates('client-1', {
      firstName: 'Ada', lastName: 'Love),lace"', propertyAddresses: ['12 Oak (St)'],
    });
    const expr = methodArgs('or')[0][0];
    // The injected punctuation is gone; what's left can't break out of or()/cs.[].
    expect(expr).toContain('and(kind.eq.person,last_name.ilike.%love%)');
    expect(expr).not.toMatch(/[")]lace/);
    expect(expr).toContain('property_addresses.cs.["12 Oak St"]');
  });
});

// The save was a full-row upsert with no precondition: two people editing one contact was
// last-write-wins with no error, and since activity_log is rewritten wholesale rather than
// appended, a concurrently-logged note just vanished. Silent data loss.
describe('upsertContact optimistic concurrency', () => {
  const contact = { id: 42, firstName: 'Ada', lastName: 'Lovelace' };

  it('asserts the expected version and returns the new one', async () => {
    reset([{ updated_at: '2026-08-06T10:00:00.000Z' }]);
    const next = await upsertContact(contact, 'user-1', 'client-1', '2026-08-05T09:00:00.000Z');

    expect(methodArgs('eq')).toEqual([
      ['id', 42],
      ['updated_at', '2026-08-05T09:00:00.000Z'],
    ]);
    // An UPDATE, never an upsert — falling back to an insert would resurrect a deleted row.
    expect(methodArgs('update')).toHaveLength(1);
    expect(h.state.calls.some(c => c.method === 'upsert')).toBe(false);
    expect(next).toBe('2026-08-06T10:00:00.000Z');
  });

  it('stamps a fresh updated_at on the row it writes', async () => {
    reset([{ updated_at: '2026-08-06T10:00:00.000Z' }]);
    await upsertContact(contact, 'user-1', 'client-1', '2026-08-05T09:00:00.000Z');
    const written = methodArgs('update')[0][0];
    expect(written.updated_at).not.toBe('2026-08-05T09:00:00.000Z');
    expect(Number.isNaN(Date.parse(written.updated_at))).toBe(false);
  });

  it('throws ContactConflictError when the version no longer matches', async () => {
    reset([]); // zero rows updated — someone else wrote first
    await expect(upsertContact(contact, 'user-1', 'client-1', '2026-08-05T09:00:00.000Z'))
      .rejects.toBeInstanceOf(ContactConflictError);
  });

  it('writes unguarded when no version is known, but still fails on a missing row', async () => {
    reset([{ updated_at: '2026-08-06T10:00:00.000Z' }]);
    await upsertContact(contact, 'user-1', 'client-1', null);
    expect(methodArgs('eq')).toEqual([['id', 42]]); // no updated_at precondition

    reset([]);
    await expect(upsertContact(contact, 'user-1', 'client-1', null))
      .rejects.not.toBeInstanceOf(ContactConflictError);
  });
});

// Regression: the tracked row version must never move backwards. A list read that starts
// before one of our writes lands returns the pre-write updated_at, and storing it made
// every later save assert a version the row no longer had — surfacing as "this contact
// changed somewhere else" on an edit made seconds after logging a note.
describe('isNewerVersion', () => {
  const A = '2026-08-18T13:27:08.473+00:00'; // pre-save, as a stale list read returns it
  const B = '2026-08-18T13:29:49.875+00:00'; // what the note's write actually produced

  it('accepts a newer version and rejects an older one', () => {
    expect(isNewerVersion(B, A)).toBe(true);
    expect(isNewerVersion(A, B)).toBe(false);
  });

  it('rejects an identical version (nothing to advance)', () => {
    expect(isNewerVersion(A, A)).toBe(false);
  });

  it('accepts anything when no version is known yet', () => {
    expect(isNewerVersion(A, undefined)).toBe(true);
    expect(isNewerVersion(A, null)).toBe(true);
  });

  it('never accepts a missing candidate', () => {
    expect(isNewerVersion(null, A)).toBe(false);
    expect(isNewerVersion(undefined, undefined)).toBe(false);
  });

  // Postgres trims trailing zeros in the fraction, so these strings vary in length. '+'
  // sorts below every digit, which is what makes the shorter form compare as the smaller
  // instant instead of the larger one.
  it('orders unequal-length fractional seconds by magnitude', () => {
    const base = '2026-08-18T13:29:49';
    expect(isNewerVersion(base + '.875+00:00', base + '.8+00:00')).toBe(true);
    expect(isNewerVersion(base + '.8+00:00',   base + '.875+00:00')).toBe(false);
    expect(isNewerVersion(base + '.9+00:00',   base + '.875+00:00')).toBe(true);
    expect(isNewerVersion(base + '.875+00:00', base + '+00:00')).toBe(true);
    expect(isNewerVersion(base + '+00:00',     base + '.875+00:00')).toBe(false);
  });

  // Microsecond-apart writes must stay distinguishable; Date.parse would call these equal.
  it('distinguishes writes inside the same millisecond', () => {
    expect(isNewerVersion('2026-08-18T13:29:49.875321+00:00', '2026-08-18T13:29:49.875123+00:00')).toBe(true);
  });

  // The exact sequence from the incident: write, then the stale read resolves after it.
  it('keeps the post-write version when a stale read lands afterwards', () => {
    const versions = new Map();
    const remember = (updatedAt) => {
      if (isNewerVersion(updatedAt, versions.get(1))) versions.set(1, updatedAt);
    };
    remember(A); // list load issued before the note
    remember(B); // the note's write confirms a new version
    remember(A); // the in-flight list read finally resolves, carrying pre-write data
    expect(versions.get(1)).toBe(B);
  });
});
