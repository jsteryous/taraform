import { supabase } from './supabase';
import { mapDbContact, mapContactToDb, normalizePhone } from './utils';
import { companyNameKey, streetKey, surnameProbe } from './dedup';
import { applyContactFilters } from './contactFilters';

// Data access for property_crm_contacts + contact_offers. Everything here is a plain
// async function over supabase-js — no React, no component state — so AppContext can be
// pure orchestration and these can be exercised without rendering anything.
//
// Companion module: api.js (clients, members, offer mutations). Between them they are the
// whole data layer; components and context should not build supabase queries themselves.
//
// Row shapes: functions named fetch*Contacts*/insert/upsert return app-shaped (camelCase)
// contacts via mapDbContact. The two bulk export helpers are the deliberate exception and
// return RAW snake_case DB rows — see their comments.

// note_count + last_note_at are the rolled-up view of contact_notes (attempt label, Due
// badge); the notes themselves load per contact in lib/notes.js. The filter itself is
// entirely server-side (see applyContactFilters).
export const LIST_FIELDS = 'id,kind,first_name,last_name,phones,bad_phones,verified_phones,email,county,status,follow_up_on,follow_up_off,email_status,lead_source,contact_method,acreage,tax_map_ids,note_count,last_note_at,updated_at,created_at,client_id,user_id';
export const PAGE_SIZE = 50;

// The one place a filtered contact query is shaped. Every read path below goes through it,
// which is what keeps the list, the count, pagination and the CSV export in agreement.
function buildQuery(clientId, filters = {}, fields = LIST_FIELDS, opts = {}) {
  let q = supabase.from('property_crm_contacts')
    .select(fields, opts)
    .eq('client_id', clientId)
    .order('updated_at', { ascending: false });
  return applyContactFilters(q, filters);
}

// One page of the list view, plus the exact total for the current filters.
export async function fetchContactsPage(clientId, filters = {}, from = 0, size = PAGE_SIZE) {
  const { data, count, error } = await buildQuery(clientId, filters, LIST_FIELDS, { count: 'exact' })
    .range(from, from + size - 1);
  if (error) throw error;
  return { contacts: (data || []).map(mapDbContact), count: count || 0 };
}

// Row count for a filter, through the same buildQuery as the list — so a StatsBar pill
// always equals the list its click produces (companies filter included).
export async function countContacts(clientId, filters = {}) {
  const { count, error } = await buildQuery(clientId, filters, 'id', { count: 'exact', head: true });
  if (error) throw error;
  return count || 0;
}

// Full row + offers for the detail overlay. Returns null when the contact is gone.
// Offers are best-effort: a failure there shouldn't blank out the contact.
export async function fetchFullContact(contactId) {
  const { data, error } = await supabase
    .from('property_crm_contacts').select('*').eq('id', contactId).maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const contact = mapDbContact(data);
  const { data: offerRows, error: offersError } = await supabase
    .from('contact_offers')
    .select('id, amount, status, notes, created_at, property_crm_contacts!inner(client_id)')
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true });
  if (offersError) console.error('fetchFullContact offers error:', offersError);
  contact.offers = offersError ? [] : (offerRows || []).map(row => ({
    id: row.id, amount: row.amount, status: row.status, notes: row.notes, createdAt: row.created_at,
  }));
  return contact;
}

// Asks the server — using the same applyContactFilters the list used — whether a contact
// still belongs in the current view. This is how a row edited in the detail overlay drops
// out of the list without a refetch and without a second, hand-maintained copy of the
// filter logic in JS. Returns true when no filters are active (nothing can drift).
export async function contactStillMatches(id, clientId, filters = {}) {
  const { data, error } = await buildQuery(clientId, filters, 'id').eq('id', id).limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

// Pages past Supabase's 1000-row cap for Export All.
// Returns RAW DB rows (snake_case, select('*')) — the CSV needs owner_address /
// property_addresses, which LIST_FIELDS omits, and App.handleExport
// reads snake_case keys directly.
export async function fetchAllFilteredContacts(clientId, filters = {}) {
  if (!clientId) return [];
  const CHUNK = 1000;
  const all = [];
  for (let from = 0; ; from += CHUNK) {
    const { data, error } = await buildQuery(clientId, filters, '*').range(from, from + CHUNK - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < CHUNK) break;
  }
  return all;
}

// Export Selected — the source objects come from the list view (LIST_FIELDS) and so lack
// owner_address / property_addresses. Also returns RAW DB rows, same reason as above.
// Chunked to stay under URL-length limits on the `in` filter.
export async function fetchContactsByIds(ids) {
  if (!ids?.length) return [];
  const CHUNK = 200;
  const all = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('property_crm_contacts')
      .select('*')
      .in('id', ids.slice(i, i + CHUNK));
    if (error) throw error;
    all.push(...(data || []));
  }
  return all;
}

// ── Duplicate detection ─────────────────────────────────────────────────────────────
//
// Dedup MUST NOT read AppContext's `contacts` array. That array is one page of the list
// (PAGE_SIZE rows), so scanning it silently compares a CSV against ~50 of your contacts
// and imports the rest as new — and it omits property_addresses entirely, which killed
// address matching outright. Both dedup callsites were doing exactly that.
//
// These two functions fetch the corpus dedup actually needs. The matching rules stay in
// dedup.js / AddContactModal — the server is used for *recall* (rows that could collide),
// the pure functions for *precision* (the county|taxId rule, etc.).
const DEDUP_FIELDS = 'id,kind,first_name,last_name,email,county,tax_map_ids,property_addresses,phones,address';

// Strip PostgREST filter-syntax + JSON control chars before interpolation, same rule as
// the search filter in contactFilters.js.
const esc = (s) => String(s).replace(/[(),{}\[\]"\\]/g, '').trim();

// Every dedup key in the client, for bulk import. Deliberately the simple approach: at
// this app's scale (low thousands of contacts) this is a few hundred KB and obviously
// correct, which beats a clever targeted query. Past ~100k contacts per client, switch to
// probing by the candidate keys instead of pulling the whole index.
export async function fetchDedupIndex(clientId) {
  if (!clientId) return [];
  const CHUNK = 1000;
  const all = [];
  for (let from = 0; ; from += CHUNK) {
    const { data, error } = await supabase
      .from('property_crm_contacts')
      .select(DEDUP_FIELDS)
      .eq('client_id', clientId)
      .order('id')
      .range(from, from + CHUNK - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < CHUNK) break;
  }
  return all.map(mapDbContact);
}

// Every company in a workspace with where its address stands, for the map and its cleanup
// list. The whole set, paged past PostgREST's row cap: a map of "the first 1000" would
// silently hide the rest (see "contacts is ONE PAGE" in src/components/CLAUDE.md).
const LOCATION_FIELDS = 'id,kind,first_name,last_name,phones,status,address,geo_status,geo_lat,geo_lng,geo_matched,follow_up_on,last_note_at';

export async function fetchCompanyLocations(clientId) {
  if (!clientId) return [];
  const CHUNK = 1000;
  const all = [];
  for (let from = 0; ; from += CHUNK) {
    const { data, error } = await supabase
      .from('property_crm_contacts')
      .select(LOCATION_FIELDS)
      .eq('client_id', clientId)
      .eq('kind', 'company')
      .order('id')
      .range(from, from + CHUNK - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < CHUNK) break;
  }
  return all.map(mapDbContact);
}

// Ids of companies with at least one linked person due for follow-up. Follow-ups live on
// people; the visit-day card uses this to call a company due. `followUp` is the resolved
// config, with or without `mine` — the same facet the queue uses, so "due" means the same
// thing in both places.
export async function fetchCompaniesWithDuePeople(clientId, followUp) {
  if (!clientId || !followUp?.days) return new Set();
  const people = [];
  const CHUNK = 1000;
  for (let from = 0; ; from += CHUNK) {
    let q = supabase.from('property_crm_contacts').select('id').eq('client_id', clientId).order('id').range(from, from + CHUNK - 1);
    q = applyContactFilters(q, { followUp });
    const { data, error } = await q;
    if (error) throw error;
    people.push(...(data || []).map(r => r.id));
    if (!data || data.length < CHUNK) break;
  }
  const out = new Set();
  for (let i = 0; i < people.length; i += 200) {
    const { data, error } = await supabase.from('contact_links').select('company_id').in('person_id', people.slice(i, i + 200));
    if (error) throw error;
    for (const r of data || []) out.add(r.company_id);
  }
  return out;
}

// Which of these contacts are due for follow-up, as a Set of ids — for a "Due" badge on a
// short list (a company's people on the map card). The server decides, through the same
// followUp facet as the queue, so the badge can't disagree with "Work the queue".
export async function fetchDueAmong(clientId, ids, followUp) {
  if (!clientId || !ids?.length || !followUp?.days) return new Set();
  let q = supabase.from('property_crm_contacts').select('id').eq('client_id', clientId).in('id', ids);
  q = applyContactFilters(q, { followUp });
  const { data, error } = await q;
  if (error) throw error;
  return new Set((data || []).map(r => r.id));
}

// Rows that could collide with ONE candidate — for the add-contact duplicate warning,
// where pulling the whole index would be wasteful. Coarse on purpose: it matches a
// tax map id in any county, and the caller's findDuplicates applies the county rule.
//
// A person is probed by surname alone (findAddDuplicates decides whether the first names
// could be one person — "Matt" / "Matthew"), and, when an existing company was picked,
// by everyone already linked to it. Person rows come back with `companyIds`.
export async function fetchDuplicateCandidates(clientId, contact, { companyId = null } = {}) {
  if (!clientId) return [];
  const ors = [];
  const isPerson = contact.kind !== 'company';
  const surname = isPerson ? surnameProbe(contact.lastName) : '';
  if (surname) ors.push(`and(kind.eq.person,last_name.ilike.%${surname}%)`);
  if (isPerson && companyId) {
    const { data, error } = await supabase
      .from('contact_links').select('person_id').eq('company_id', companyId).limit(500);
    if (error) throw error;
    const ids = (data || []).map(r => r.person_id).filter(Number.isFinite);
    if (ids.length) ors.push(`id.in.(${ids.join(',')})`);
  }
  // A company has one name, held in first_name.
  // Probed on its first distinctive word, so "Acme Inc" finds "The Acme Co";
  // companyNameKey decides whether they really are the same name.
  if (contact.kind === 'company') {
    const core = companyNameKey(contact.firstName).split(' ')[0];
    if (core) ors.push(`and(kind.eq.company,first_name.ilike.%${core}%)`);
    // A company's street address, probed on its house number; streetKey decides.
    const street = streetKey(contact.address);
    if (street) ors.push(`and(kind.eq.company,address.ilike.${street.street.split(' ')[0]}%)`);
  }
  // phones_digits holds every number as bare digits (db/20260622_phone_search.sql).
  for (const p of contact.phones || []) {
    const d = normalizePhone(String(p));
    if (d.length === 10) ors.push(`phones_digits.ilike.%${d}%`);
  }
  // ilike treats _ and * as wildcards, so this can over-match; findDuplicates re-checks exactly.
  const email = esc(contact.email || '');
  if (email) ors.push(`email.ilike.${email}`);
  for (const t of contact.taxMapIds || []) { const v = esc(t); if (v) ors.push(`tax_map_ids.cs.["${v}"]`); }
  for (const a of contact.propertyAddresses || []) { const v = esc(a); if (v) ors.push(`property_addresses.cs.["${v}"]`); }
  if (!ors.length) return [];

  const { data, error } = await supabase
    .from('property_crm_contacts')
    .select(DEDUP_FIELDS)
    .eq('client_id', clientId)
    .or(ors.join(','))
    .limit(200);
  if (error) throw error;
  const rows = (data || []).map(mapDbContact);
  // Which companies each candidate person works at, for the "same company" rule.
  const personIds = rows.filter(r => r.kind !== 'company').map(r => r.id);
  if (isPerson && companyId && personIds.length) {
    const { data: links, error: linkErr } = await supabase
      .from('contact_links').select('person_id,company_id').in('person_id', personIds);
    if (linkErr) throw linkErr;
    const byPerson = new Map();
    for (const l of links || []) {
      if (!byPerson.has(l.person_id)) byPerson.set(l.person_id, []);
      byPerson.get(l.person_id).push(l.company_id);
    }
    for (const r of rows) r.companyIds = byPerson.get(r.id) || [];
  }
  return rows;
}

// New contact: the DB owns the id (property_crm_contacts_id_seq), so insert without one
// and read the generated row back — a client-minted id collides across members/devices.
export async function insertContact(contact, userId, clientId) {
  const record = mapContactToDb(contact, userId, clientId);
  delete record.id;
  const { data, error } = await supabase.from('property_crm_contacts')
    .insert({ ...record, updated_at: new Date().toISOString() })
    .select().single();
  if (error) throw error;
  return mapDbContact(data);
}

// Bulk insert for the CSV import, in chunks of 500 (one request per chunk). Same row
// shape as insertContact; returns the saved contacts with their DB-made ids.
export async function insertContacts(contacts, userId, clientId, chunk = 500) {
  const records = contacts.map(c => {
    const r = mapContactToDb(c, userId, clientId);
    delete r.id;
    return r;
  });
  const saved = [];
  for (let i = 0; i < records.length; i += chunk) {
    const { data, error } = await supabase.from('property_crm_contacts').insert(records.slice(i, i + chunk)).select();
    if (error) throw error;
    saved.push(...(data || []).map(mapDbContact));
  }
  return saved;
}

// Add phones to an existing contact (CSV import found it with numbers we lacked). Bumps
// updated_at, which upsertContact's concurrency guard relies on (see root CLAUDE.md).
export async function addPhones(contact, newPhones) {
  const phones = [...new Set([...(contact.phones || []), ...newPhones])];
  const { error } = await supabase.from('property_crm_contacts')
    .update({ phones, updated_at: new Date().toISOString() })
    .eq('id', contact.id);
  if (error) throw error;
  return phones;
}

// Raised when a save's optimistic-concurrency precondition fails: the row moved since we
// last read it, so writing would silently overwrite whatever the other editor did.
export class ContactConflictError extends Error {
  constructor(message = 'This contact changed somewhere else — your edit was not saved. Reopen it to see the current version.') {
    super(message);
    this.name = 'ContactConflictError';
  }
}

// Existing contact. `expectedUpdatedAt` is the version the caller last saw; the write only
// lands if the row still carries it.
//
// Without this the save was a full-row upsert with no precondition, so two people editing
// one contact was last-write-wins with no error. Silent data loss, invisible at one user
// and live at two. (Notes were the worst case and have since moved to their own table,
// see lib/notes.js, but every other field still rides on this guard.) Passing null keeps the old unguarded
// behaviour for callers that have no version to offer.
//
// Returns the new server updated_at so the caller can advance its version.
export async function upsertContact(contact, userId, clientId, expectedUpdatedAt = null) {
  const record = mapContactToDb(contact, userId, clientId);
  const stamp = new Date().toISOString();
  let q = supabase.from('property_crm_contacts')
    .update({ ...record, updated_at: stamp })
    .eq('id', contact.id);
  if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await q.select('updated_at');
  if (error) throw error;
  // Zero rows means the id+version pair matched nothing: either someone else wrote first,
  // or the row is gone. Never fall back to an insert — that would resurrect a deleted row.
  if (!data?.length) {
    if (expectedUpdatedAt) throw new ContactConflictError();
    throw new Error('Contact not found — it may have been deleted.');
  }
  return data[0].updated_at;
}

// Is `candidate` a strictly newer row version than `known`? updated_at only ever moves
// forward — every writer stamps now() — so a candidate that isn't newer is stale data from
// a read that started before a write landed, never a legitimate new version. Callers use
// this to keep the tracked version monotonic; see rememberVersions in AppContext.
//
// Lexicographic compare is exact here rather than lucky: PostgREST renders timestamptz as
// a fixed-width `YYYY-MM-DDTHH:MM:SS[.ffffff]+00:00`, so the fields align, and the fraction
// orders correctly digit-by-digit because '+' (0x2B) sorts below every digit — '.8+00:00'
// lands before '.875+00:00', which is right. Date.parse would flatten to milliseconds and
// call two writes in the same millisecond equal, which Postgres's microseconds do not.
export function isNewerVersion(candidate, known) {
  if (!candidate) return false;
  if (!known) return true;
  return candidate > known;
}

export async function deleteContactById(id) {
  const { error } = await supabase.from('property_crm_contacts').delete().eq('id', id);
  if (error) throw error;
}
