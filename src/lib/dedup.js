import { normalizePhone } from './utils';

// Import duplicate detection — pure functions extracted from ImportModal so they can
// be unit-tested (see dedup.test.js). O(n+m): build lookup maps once, then probe.
//
// Tax map IDs are only unique within a county, so byTaxId is keyed by `county|id`
// (see src/lib/CLAUDE.md). Name and property-address matches are global.

// Build O(1) lookup maps from existing contacts — used in ImportModal.handlePreview.
export function buildLookupMaps(contacts) {
  const byName = new Map();
  const byAddress = new Map();
  const byTaxId = new Map();
  for (const c of contacts) {
    if (c.firstName && c.lastName) {
      byName.set(`${c.firstName.toLowerCase()}|${c.lastName.toLowerCase()}`, c);
    }
    for (const a of c.propertyAddresses || []) byAddress.set(a.toLowerCase(), c);
    // Tax map IDs are only unique within a county — key by county|id so same parcel ID
    // in a different county isn't flagged as a duplicate.
    const cKey = (c.county || '').toLowerCase();
    for (const t of c.taxMapIds || []) byTaxId.set(`${cKey}|${t.toLowerCase()}`, c);
  }
  return { byName, byAddress, byTaxId };
}

export function findDuplicate(contact, { byName, byAddress, byTaxId }) {
  if (contact.firstName && contact.lastName) {
    const match = byName.get(`${contact.firstName.toLowerCase()}|${contact.lastName.toLowerCase()}`);
    if (match) return match;
  }
  for (const a of contact.propertyAddresses || []) {
    const match = byAddress.get(a.toLowerCase());
    if (match) return match;
  }
  const cKey = (contact.county || '').toLowerCase();
  for (const t of contact.taxMapIds || []) {
    const match = byTaxId.get(`${cKey}|${t.toLowerCase()}`);
    if (match) return match;
  }
  return null;
}

// ── Add-contact warning ─────────────────────────────────────────────────────────────
//
// One new contact against the rows fetchDuplicateCandidates pulled back. Looser than the
// import rules on purpose: this is a warning the person can wave through with "Save
// anyway", so a false alarm costs one click and a missed duplicate costs a second card
// that splits the history. Each match says why, so the warning can show it.


// Words that say what kind of entity a company is rather than which one. "Acme", "Acme,
// Inc." and "The Acme Co" are the same business to anyone reading a Google Maps listing.
const COMPANY_SUFFIXES = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'lp', 'pllc', 'pc', 'pa', 'ltd', 'limited',
  'co', 'corp', 'corporation', 'company', 'companies', 'group', 'holdings',
]);

export function companyNameKey(name) {
  const words = String(name || '').toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(Boolean);
  if (words[0] === 'the' && words.length > 1) words.shift();
  while (words.length > 1 && COMPANY_SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(' ');
}

const STREET_WORDS = {
  street: 'st', road: 'rd', avenue: 'ave', av: 'ave', drive: 'dr', boulevard: 'blvd',
  highway: 'hwy', lane: 'ln', parkway: 'pkwy', court: 'ct', place: 'pl', circle: 'cir',
  terrace: 'ter', trail: 'trl', square: 'sq', way: 'way', pike: 'pike', center: 'ctr',
  north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
};
const UNIT_WORDS = new Set(['suite', 'ste', 'unit', 'apt', 'bldg', 'building', 'floor', 'fl', 'rm', 'room']);

// The street line of an address ("123 Main Street, Suite 4, Greenville, SC" → street
// "123 main st", unit "4"). Only the part before the first comma that isn't a unit:
// Google Maps, a typed address and a CSV all agree on the street far more often than on
// how they spell the city/state/zip.
export function streetKey(address) {
  const parts = String(address || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const words = parts[0].replace(/#/g, ' # ').replace(/[^a-z0-9# ]+/g, ' ').split(/\s+/).filter(Boolean);
  let unit = '';
  const street = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (UNIT_WORDS.has(w) || w === '#') { unit = words.slice(i + 1).join(' ').replace(/^#\s*/, ''); break; }
    street.push(STREET_WORDS[w] || w);
  }
  // "Suite 4" written as its own comma part.
  if (!unit && parts[1]) {
    const m = parts[1].match(/^(?:suite|ste|unit|apt|bldg|building|floor|fl|rm|room|#)\s*#?\s*(.+)$/);
    if (m) unit = m[1].trim();
  }
  // A street with no house number is too vague to call two businesses the same.
  if (street.length < 2 || !/\d/.test(street[0])) return null;
  return { street: street.join(' '), unit };
}

// Same building, and not two different suites in it. One side with a suite and the other
// without is still flagged — that's usually the same place typed with less detail.
function sameStreetAddress(a, b) {
  const ka = streetKey(a), kb = streetKey(b);
  if (!ka || !kb || ka.street !== kb.street) return false;
  return !(ka.unit && kb.unit && ka.unit !== kb.unit);
}

const phoneKeys = phones => (phones || []).map(p => normalizePhone(String(p))).filter(d => d.length === 10);

// ── People's names ──────────────────────────────────────────────────────────────────
//
// "Matt Hollis" typed against a saved "Matthew Hollis" is the same person to anyone
// reading the list, and an exact-match rule waved it straight through (2026-12-02). So a
// person's name is compared loosely: surname without punctuation or credentials, first
// name allowing short forms, common nicknames and a bare initial.

// Credentials and generational suffixes people type after a surname ("Carver CCIM").
const NAME_SUFFIXES = new Set([
  'jr', 'sr', 'ii', 'iii', 'iv', 'v', 'esq', 'cpa', 'ccim', 'sior', 'cfa', 'cfp', 'pe',
  'md', 'phd', 'dds', 'dvm', 'jd', 'mba', 'pa', 'aia', 'pmp', 'crpc', 'chfc', 'clu',
]);

// "de la Croix", "Delacroix" and "De La Croix, Jr." all key to "delacroix".
export function surnameKey(last) {
  const words = String(last || '').toLowerCase().replace(/[^a-z\s]+/g, ' ').split(/\s+/).filter(Boolean);
  while (words.length > 1 && NAME_SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join('');
}

// The longest word of a surname — what the DB probe searches on, so "de la Croix"
// finds "Delacroix" and "Carver CCIM" finds "Carver"; surnameKey then decides.
export function surnameProbe(last) {
  const words = String(last || '').toLowerCase().replace(/[^a-z\s]+/g, ' ').split(/\s+/)
    .filter(w => w.length >= 2 && !NAME_SUFFIXES.has(w));
  return words.sort((a, b) => b.length - a.length)[0] || '';
}

// Nicknames that are not just the start of the formal name (those are caught by the
// prefix rule: Matt/Matthew, Chris/Christopher, Dan/Daniel). Each group is one name.
const NICKNAME_GROUPS = [
  ['william', 'bill', 'billy', 'will', 'willie', 'liam'],
  ['robert', 'bob', 'bobby', 'rob', 'robbie', 'bert'],
  ['richard', 'rick', 'ricky', 'rich', 'dick'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['michael', 'mike', 'mikey', 'mick'],
  ['thomas', 'tom', 'tommy'],
  ['john', 'jack', 'johnny', 'jon'],
  ['jonathan', 'jon', 'johnny'],
  ['joseph', 'joe', 'joey'],
  ['anthony', 'tony'],
  ['andrew', 'andy', 'drew'],
  ['nicholas', 'nick', 'nicky'],
  ['charles', 'charlie', 'chuck', 'chas'],
  ['edward', 'ed', 'eddie', 'ted', 'ned'],
  ['theodore', 'ted', 'teddy', 'theo'],
  ['henry', 'hank', 'harry'],
  ['harold', 'hal', 'harry'],
  ['gerald', 'jerry', 'gerry'],
  ['lawrence', 'larry'],
  ['laurence', 'larry'],
  ['stephen', 'steven', 'steve', 'stevie'],
  ['gabriel', 'gabe'],
  ['jacob', 'jake'],
  ['peter', 'pete'],
  ['kenneth', 'ken', 'kenny'],
  ['donald', 'don', 'donnie'],
  ['ronald', 'ron', 'ronnie'],
  ['raymond', 'ray'],
  ['francis', 'frank', 'fran'],
  ['franklin', 'frank'],
  ['frederick', 'fred', 'freddie'],
  ['walter', 'walt', 'wally'],
  ['leonard', 'leo', 'len', 'lenny'],
  ['patrick', 'pat', 'paddy'],
  ['samuel', 'sam', 'sammy'],
  ['zachary', 'zach', 'zack'],
  ['elizabeth', 'liz', 'lizzie', 'beth', 'betsy', 'betty', 'eliza'],
  ['katherine', 'catherine', 'kathryn', 'kate', 'katie', 'kathy', 'cathy', 'kat', 'kay'],
  ['margaret', 'maggie', 'meg', 'peggy', 'marge', 'margie'],
  ['rebecca', 'becky', 'becca'],
  ['jennifer', 'jen', 'jenn', 'jenny'],
  ['susan', 'sue', 'susie', 'suzy'],
  ['suzanne', 'sue', 'suzy'],
  ['deborah', 'debra', 'deb', 'debbie'],
  ['patricia', 'pat', 'patty', 'trish', 'tricia'],
  ['abigail', 'abby', 'abbie'],
  ['victoria', 'vicky', 'tori'],
  ['christine', 'christina', 'chris', 'tina', 'chrissy'],
  ['alexandra', 'alex', 'lexi', 'sandra', 'sandy'],
  ['alexander', 'alex', 'xander', 'sandy'],
  ['jessica', 'jess', 'jessie'],
  ['cynthia', 'cindy'],
  ['dorothy', 'dot', 'dottie'],
  ['barbara', 'barb', 'barbie'],
  ['eleanor', 'ellie', 'nora'],
];
const NICKNAMES = new Map();
for (const group of NICKNAME_GROUPS) {
  for (const n of group) {
    if (!NICKNAMES.has(n)) NICKNAMES.set(n, new Set());
    for (const m of group) NICKNAMES.get(n).add(m);
  }
}

// The first word of a first name, letters only: "Matthew J." → "matthew", "J.R." → "jr".
const firstKey = first => (String(first || '').toLowerCase().split(/\s+/)[0] || '').replace(/[^a-z]+/g, '');

// Could these two first names belong to one person? Same name, a bare initial ("J" /
// "John"), one the start of the other ("Matt" / "Matthew", three letters or more), or
// known nicknames ("Bill" / "William").
export function firstNamesCompatible(a, b) {
  const x = firstKey(a), y = firstKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length === 1 || y.length === 1) return x[0] === y[0];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 3 && long.startsWith(short)) return true;
  return !!NICKNAMES.get(x)?.has(y);
}

// Returns the matching rows, each with `why`: the reasons it matched, for the warning.
// `companyId` is the company the new person is being linked to, if an existing one was
// picked; rows carry `companyIds` (from fetchDuplicateCandidates) to compare against.
export function findAddDuplicates(contact, existing, { companyId = null } = {}) {
  const isCompany = contact.kind === 'company';
  const nameKey = isCompany ? companyNameKey(contact.firstName) : '';
  const lastKey = isCompany ? '' : surnameKey(contact.lastName);
  const phones = phoneKeys(contact.phones);
  const out = [];
  for (const c of existing) {
    if (c.id === contact.id) continue;
    const why = [];
    if (!isCompany && c.kind !== 'company') {
      const sameLast = !!lastKey && surnameKey(c.lastName) === lastKey;
      const firstOk = firstNamesCompatible(contact.firstName, c.firstName);
      const exact = sameLast && !!firstKey(contact.firstName) && firstKey(contact.firstName) === firstKey(c.firstName);
      if (exact) why.push('same name');
      else if (sameLast && firstOk) why.push('similar name');
      // Same workplace plus either half of the name: "Jim" (no surname) at Acme,
      // or a surname with a first name nobody would guess was a nickname.
      if (companyId && (c.companyIds || []).includes(companyId) && (sameLast || firstOk)) why.push('same company');
    }
    // A company has one name. Only another company can be its duplicate — a person who
    // happens to share the first name is not.
    if (isCompany && nameKey && c.kind === 'company' && companyNameKey(c.firstName) === nameKey) why.push('same name');
    if (phones.length && phoneKeys(c.phones).some(p => phones.includes(p))) why.push('same phone');
    if (isCompany && contact.address && c.kind === 'company' && c.address && sameStreetAddress(contact.address, c.address)) why.push('same address');
    if (contact.email && c.email?.trim().toLowerCase() === contact.email.trim().toLowerCase()) why.push('same email');
    if (contact.propertyAddresses?.length && c.propertyAddresses?.length &&
        contact.propertyAddresses.some(a1 => c.propertyAddresses.some(a2 => a1.toLowerCase() === a2.toLowerCase()))) why.push('same property');
    // Tax map IDs are only unique within a county — same parcel ID in different counties is fine.
    if (contact.taxMapIds?.length && c.taxMapIds?.length && contact.county && c.county &&
        contact.county.toLowerCase() === c.county.toLowerCase() &&
        contact.taxMapIds.some(t1 => c.taxMapIds.some(t2 => t1.toLowerCase() === t2.toLowerCase()))) why.push('same parcel');
    if (why.length) out.push({ ...c, why });
  }
  return out;
}
