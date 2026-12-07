// Is any facet of the filter object actually narrowing the result set? Used to skip work
// that only matters under an active filter (the post-save drift re-check, the "(filtered)"
// suffix on an export).
export function hasActiveFilters(f) {
  if (!f) return false;
  // `statuses` is null for "all" and an array (possibly empty) for any explicit choice;
  // ?? null keeps a partial object like {} from reading as filtered.
  return !!(f.search || (f.statuses ?? null) !== null || f.counties?.length || f.phone || f.email || f.activity || f.followUp || f.familiarity?.length);
}

// Local calendar date as YYYY-MM-DD — the comparison unit for follow_up_on (a DATE
// column): "due" means the user's local today or earlier, no timezone midnight skew.
export function todayStr(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// How stale a contact's notes may get before its status resurfaces it, in days.
// `statusDays` holds per-status overrides on top of the default `days` — a Hot Lead
// resurfaces weekly while a merely Contacted one waits the full 90. Returns null when
// the status isn't auto-eligible at all (only a manual date can queue it).
export function followUpWindow(status, followUp) {
  if (!followUp?.days) return null;
  if (!(followUp.statuses || []).includes(status)) return null;
  return followUp.statusDays?.[status] ?? followUp.days;
}

// Per-contact "due for follow-up" predicate, used *only* to render the ContactDetail
// "Due" badge — filtering by follow-up happens server-side in applyContactFilters below.
// It is not a filter mirror: nothing routes rows in or out of the list based on it, so a
// disagreement with the SQL costs a wrong badge, not a wrong result set.
//
// `followUp` is the resolved client config ({ days, statuses, statusDays } from
// resolveConfig().followUp). A status in excludeStatuses is never due, full stop. Failing
// that a manual follow_up_on date wins — set, it alone decides (arrived = due, future =
// not due, even outside the auto statuses); unset, the auto rule applies: an eligible
// status with no note within that status's window (never-noted counts as due —
// last_note_at null is the most overdue).
export function isFollowUpDue(contact, followUp) {
  if (!followUp?.days) return false;
  // excludeStatuses outranks even a manual date: a dead lead is never in the call queue.
  if ((followUp.excludeStatuses || []).includes(contact.status)) return false;
  if (contact.followUpOff) return false;
  if (contact.followUpOn) return contact.followUpOn <= todayStr();
  // A company is queued only by a date set on it by hand (a walk-in, 2026-12-07); the
  // cadence and the stale-note rule are for people. See applyContactFilters.
  if (contact.kind === 'company') return false;
  const window = followUpWindow(contact.status, followUp);
  if (!window) return false;
  // lastNoteAt is the last_note_at column, rolled up from contact_notes by a trigger.
  const last = contact.lastNoteAt ? new Date(contact.lastNoteAt) : null;
  return !last || last < new Date(Date.now() - window * 86400000);
}

// When a contact with no follow_up_on comes due under the auto rule: its last note plus
// its status's window, as YYYY-MM-DD. Lets the detail page show a real date instead of
// an empty field for a contact the queue will resurface on its own. null when the auto
// rule doesn't apply (status not eligible, excluded, or a manual date is set), and when
// it has never been noted — that contact is due now, which the Due badge already says.
export function autoFollowUpDate(contact, followUp) {
  if (contact.kind === 'company' || contact.followUpOff || contact.followUpOn || !contact.lastNoteAt) return null;
  if ((followUp?.excludeStatuses || []).includes(contact.status)) return null;
  const window = followUpWindow(contact.status, followUp);
  if (!window) return null;
  const d = new Date(contact.lastNoteAt);
  d.setDate(d.getDate() + window);
  return todayStr(d);
}

// The follow-up facet for one person: the workspace's resolved follow-up config plus whose
// queue it is. Every caller that turns the facet on goes through here, so the dashboard
// count, "Work the queue" and the list's checkbox cannot disagree about whose calls show.
export function myFollowUps(followUp, userId) {
  return followUp ? { ...followUp, mine: userId || null } : null;
}

// Pure query-shaping for property_crm_contacts list/export.
// Takes a PostgREST query builder `q` and the current `filters` object, applies
// the active filters, and returns the builder. No supabase/component state here so
// it can be unit-tested against a mock builder (see contactFilters.test.js).
//
// jsonb columns (phones, tax_map_ids, property_addresses) use JSON-array containment
// syntax `cs.["value"]` — see src/lib/CLAUDE.md for the rule.
export function applyContactFilters(q, filters = {}) {
  // Companies are hidden unless asked for (EMPTY_FILTERS.companies is false). Only an
  // explicit false hides them, so callers that build their own filter object (the
  // dashboard's queue count) see everyone. A search looks past it: hunting for a
  // company by name shouldn't need the filter first. kind is NOT NULL (db/20261113_companies.sql).
  // The follow-up facet decides kinds for itself (below), so it looks past this too —
  // "Work the queue" starts from EMPTY_FILTERS and must still show a company that is due.
  if (filters.companies === false && !filters.search?.trim() && !filters.followUp?.days) q = q.eq('kind', 'person');
  // 'only' is the opposite facet: companies and nothing else, search or not — a list of
  // businesses to work through.
  if (filters.companies === 'only') q = q.eq('kind', 'company');
  if (filters.statuses?.length) q = q.in('status', filters.statuses);
  // How well the team knows them: the warmest level any teammate has set, rolled up by a
  // trigger into familiarity_level (db/20261120_familiarity_level.sql). An array of
  // 0 (haven't met) … 3 (know well); empty means any.
  if (filters.familiarity?.length) q = q.in('familiarity_level', filters.familiarity);
  if (filters.counties?.length) q = q.in('county', filters.counties);
  // has_good_phone (db/20260713_filter_columns.sql) is true iff a non-struck number
  // exists, so "missing" correctly covers both no-phone and all-struck contacts.
  if (filters.phone === 'has')     q = q.eq('has_good_phone', true);
  if (filters.phone === 'missing') q = q.eq('has_good_phone', false);
  if (filters.email === 'has')     q = q.not('email', 'is', null).neq('email', '');
  if (filters.email === 'missing') q = q.or('email.is.null,email.eq.');

  // Note-activity via the last_note_at generated column (max note timestamp). lt = has a
  // note within the last N days; gt = last note older than N days, which includes
  // never-noted contacts ("who haven't we touched in N days"); note_never is exactly-never.
  if (filters.activity) {
    const [type, op, days] = filters.activity.split('_');
    if (type === 'note') {
      if (op === 'never') {
        q = q.is('last_note_at', null);
      } else {
        const n = parseInt(days, 10);
        if (!isNaN(n)) {
          const cutoff = new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
          // lt = a note within the last N days; gt = last note older than N days (or none).
          if (op === 'lt') q = q.gte('last_note_at', cutoff);
          else if (op === 'gt') q = q.or(`last_note_at.lt.${cutoff},last_note_at.is.null`);
        }
      }
    }
  }

  // Follow-up queue — filters.followUp carries the resolved config ({ days, statuses,
  // statusDays }) so this stays a pure function of its inputs. Due = manual follow_up_on
  // has arrived, OR no manual date + auto-eligible status + last note older than that
  // status's window (or never). isFollowUpDue above expresses the same rule for the
  // detail badge, but this clause is the only one that decides what's in the list.
  if (filters.followUp?.days) {
    // Statuses are grouped by window, one and(...) branch per distinct cadence: Hot Lead
    // (7d) and Contacted (90d) need different cutoffs, so they can't share an in.() list.
    const byWindow = new Map();
    for (const s of filters.followUp.statuses || []) {
      const w = followUpWindow(s, filters.followUp);
      if (!w) continue;
      if (!byWindow.has(w)) byWindow.set(w, []);
      byWindow.get(w).push(s);
    }
    // Status values may contain spaces/slashes ("Offer Rejected/NFS") — quote them for
    // the in.() list. None contain commas or quotes (they come from client config).
    const auto = [...byWindow].map(([w, group]) => {
      const cutoff = new Date(Date.now() - w * 86400000).toISOString();
      const list = group.map((s) => `"${s}"`).join(',');
      return `and(kind.eq.person,follow_up_on.is.null,status.in.(${list}),or(last_note_at.is.null,last_note_at.lt.${cutoff}))`;
    });
    // The manual-date branch is otherwise status-blind, which was harmless while dates
    // were set by hand and rare. The cadence sets one on every call, so without this a
    // contact called once and then marked Dead/Pass would resurface every 60 days
    // forever. Excluding at the filter (not by clearing the date on the status change)
    // fixes every writer at once and is reversible — revive the lead and its date is
    // still there. Quoted like the in.() lists above: values can contain '/'.
    const excluded = filters.followUp.excludeStatuses || [];
    const manual = excluded.length
      ? `and(follow_up_on.lte.${todayStr()},status.not.in.(${excluded.map((s) => `"${s}"`).join(',')}))`
      : `follow_up_on.lte.${todayStr()}`;
    q = q.or([manual, ...auto].join(','));
    // The stale-note branches above are people only (kind.eq.person): a company's last
    // contact is rolled up from its people's notes (db/20261120_company_last_contact.sql),
    // so auto-queueing companies would be the same call twice — or a company that looks
    // "never contacted" after you've met its CEO. The manual-date branch takes either
    // kind: a business you mean to walk into, with nobody to put the date on yet, is
    // queued by the date you set on it (2026-12-07). "Companies only" still narrows it.
    // Someone you've decided not to follow up with (moved away, asked not to be called)
    // stays off the queue whatever their status or dates say (db/20261202_follow_up_off.sql).
    q = q.eq('follow_up_off', false);

    // The queue is per person: `mine` is the signed-in user's id, added by myFollowUps
    // below. A follow-up belongs to whoever wrote the contact's latest note — a note is a
    // call, and logging one is what scheduled the next (last_note_by, rolled up by the
    // contact_notes_rollup trigger, db/20261113_last_note_by.sql). A contact nobody has
    // noted falls back to user_id, the last person to save it, i.e. whoever set the date
    // or the status. A second .or() ANDs with the one above. The id is a uuid from the
    // session, safe to interpolate.
    const mine = filters.followUp.mine;
    if (mine) q = q.or(`last_note_by.eq.${mine},and(last_note_by.is.null,user_id.eq.${mine})`);
  }

  if (filters.search) {
    // tax_map_ids, property_addresses are jsonb (not text[]) — cs uses JSON array
    // syntax `cs.["value"]`, not Postgres array literal `cs.{value}`. Exact-element match,
    // case-sensitive. Partial/case-insensitive would need an RPC.
    // Strip PostgREST filter-syntax + JSON control chars before interpolation.
    const raw = filters.search.trim().replace(/[(),{}\[\]"\\]/g, '');
    const s   = raw.toLowerCase();
    const words = s.split(/\s+/).filter(Boolean);
    const arrayMatch = `tax_map_ids.cs.["${raw}"],property_addresses.cs.["${raw}"]`;
    // Phones are stored formatted ("(864) 555-1234"); match against the digit-only
    // generated column (db/20260622_phone_search.sql) so any format the user types —
    // or just the last 4 digits — finds the number. Threshold: 4 digits normally
    // (keeps street/parcel numbers inside mixed queries from flooding name searches),
    // but 3 when the query is nothing but digits/phone punctuation — a bare area code
    // ("919") is unambiguously a phone search. Digits are 0-9 only, so safe to
    // interpolate verbatim. See src/lib/CLAUDE.md.
    const digits = filters.search.replace(/\D/g, '');
    const phoneLike = /^[\d\s().+-]+$/.test(filters.search.trim());
    const phoneMatch = digits.length >= (phoneLike ? 3 : 4) ? `,phones_digits.ilike.%${digits}%` : '';
    if (words.length === 1) {
      q = q.or(`first_name.ilike.%${s}%,last_name.ilike.%${s}%,county.ilike.%${s}%,owner_address.ilike.%${s}%,email.ilike.%${s}%,${arrayMatch}${phoneMatch}`);
    } else if (words.length > 1) {
      const first = words[0];
      const last  = words.slice(1).join(' ');
      q = q.or(`and(first_name.ilike.%${first}%,last_name.ilike.%${last}%),owner_address.ilike.%${s}%,${arrayMatch}${phoneMatch}`);
    }
  }

  return q;
}
