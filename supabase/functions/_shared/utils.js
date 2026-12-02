// GENERATED FILE — DO NOT EDIT.
// Copied from src/lib/ by scripts/sync-edge-shared.mjs. Edit the original and run
// `npm run sync:edge`. src/lib/edgeShared.test.js fails if these drift apart.
export function formatPhone(raw) {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6)}`;
  if (digits.length === 11 && digits[0] === '1') return `(${digits.slice(1,4)}) ${digits.slice(4,7)}-${digits.slice(7)}`;
  return raw;
}

export function normalizePhone(phone) {
  return phone.replace(/\D/g, '').slice(-10);
}

const COUNTY_ALIASES = {
  'gvl': 'Greenville', 'greer': 'Greenville', 'greenville': 'Greenville', 'greenville county': 'Greenville',
  'sptbg': 'Spartanburg', 'spartanburg': 'Spartanburg', 'spartanburg county': 'Spartanburg',
  'anderson': 'Anderson', 'anderson county': 'Anderson',
  'pickens': 'Pickens', 'pickens county': 'Pickens',
  'cherokee': 'Cherokee', 'cherokee county': 'Cherokee',
  'laurens': 'Laurens', 'laurens county': 'Laurens',
  'union': 'Union', 'union county': 'Union',
  'york': 'York', 'york county': 'York',
  'chester': 'Chester', 'chester county': 'Chester',
  'oconee': 'Oconee', 'oconee county': 'Oconee',
};

export function normalizeCounty(county) {
  if (!county) return county;
  const key = county.trim().toLowerCase();
  return COUNTY_ALIASES[key] || county.trim().replace(/\b\w/g, l => l.toUpperCase());
}

export function toTitleCase(str) {
  if (!str) return str;
  return str.replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

export function getBarClass(status) {
  const map = {
    'New Lead': 'bar-new-lead',
    'Contacted': 'bar-contacted',
    'Hot Lead': 'bar-hot-lead',
    'Offer Made': 'bar-offer-made',
    'Offer Rejected/NFS': 'bar-offer-rejected',
    'UC': 'bar-uc',
    'Closed': 'bar-closed',
    'Dead/Pass': 'bar-dead-pass',
  };
  return map[status] || 'bar-new-lead';
}

export function getStatusClass(status) {
  const map = {
    'New Lead': 'status-new-lead',
    'Contacted': 'status-contacted',
    'Hot Lead': 'status-hot-lead',
    'Offer Made': 'status-offer-made',
    'Offer Rejected/NFS': 'status-offer-rejected',
    'UC': 'status-uc',
    'Closed': 'status-closed',
    'Dead/Pass': 'status-dead-pass',
    'Buyer': 'status-buyer',
  };
  return map[status] || 'status-new-lead';
}

export function mapDbContact(d) {
  return {
    id: d.id,
    // 'person' | 'company'. A company keeps its whole name in firstName.
    kind: d.kind || 'person',
    firstName: d.first_name,
    lastName: d.last_name,
    phones: d.phones || [],
    badPhones: d.bad_phones || [], // normalized digits of numbers marked "no good"
    verifiedPhones: d.verified_phones || [], // normalized digits of numbers marked "verified" (opposite of bad_phones)
    email: d.email || '',
    ownerAddress: d.owner_address,
    propertyAddresses: d.property_addresses || [],
    // A company's street address (one line). Undefined when the row was read without it
    // (LIST_FIELDS), so a save from a list row leaves the column alone.
    address: d.address ?? undefined,
    // Derived from `address` by the server (db/20261120_company_address_geo.sql).
    // Read-only: mapContactToDb never sends them, and a trigger refuses them anyway.
    geoStatus: d.geo_status ?? null,
    geoLat: d.geo_lat ?? null,
    geoLng: d.geo_lng ?? null,
    geoMatched: d.geo_matched ?? null,
    county: normalizeCounty(d.county),
    taxMapIds: d.tax_map_ids || [],
    status: d.status,
    followUpOn: d.follow_up_on || null,
    // undefined when the row was read without it, so a save can't flip it back on.
    followUpOff: d.follow_up_off ?? undefined,
    leadSource: d.lead_source || '',
    contactMethod: d.contact_method || '',
    acreage: d.acreage || '',
    emailStatus: d.email_status || 'eligible',
    notes: d.notes,
    offers: d.offers || [],
    // Rolled up from contact_notes by a DB trigger. Read-only here: mapContactToDb does
    // not send them back, so a save can never overwrite what the trigger computed.
    noteCount: d.note_count ?? 0,
    lastNoteAt: d.last_note_at || null,
    customFields: d.custom_fields || {},
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    clientId: d.client_id,
  };
}

export function mapContactToDb(contact, userId, clientId) {
  return {
    id: contact.id,
    user_id: userId,
    client_id: clientId,
    kind: contact.kind || 'person',
    first_name: contact.firstName,
    last_name: contact.lastName,
    phones: contact.phones,
    bad_phones: contact.badPhones || [],
    verified_phones: contact.verifiedPhones || [],
    email: contact.email || null,
    lead_source:    contact.leadSource    || null,
    contact_method: contact.contactMethod || null,
    acreage:        contact.acreage       || null,
    owner_address: contact.ownerAddress,
    property_addresses: contact.propertyAddresses,
    // undefined is dropped from the JSON, leaving the column untouched; '' clears it.
    address: contact.address,
    county: contact.county,
    tax_map_ids: contact.taxMapIds,
    status: contact.status,
    follow_up_on: contact.followUpOn || null,
    // undefined is dropped from the JSON, leaving the column untouched.
    follow_up_off: contact.followUpOff,
    notes: contact.notes,
    custom_fields: contact.customFields || {},
    created_at: contact.createdAt,
    updated_at: contact.updatedAt,
  };
}

// "Lot Size (ac)" -> "lot_size_ac": a custom field's key, from its label or as typed.
export function fieldKey(label) {
  return (label || '').trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
}

export function parseCustomFieldDefs(raw) {
  if (!raw) return [];
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return []; }
}

export function parseCSV(text) {
  const lines = text.trim().replace(/\r/g, '').split('\n');
  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
  return {
    headers,
    rows: lines.slice(1).map(line => {
      const values = [];
      let current = '', inQuotes = false;
      for (const char of line) {
        if (char === '"') { inQuotes = !inQuotes; }
        else if (char === ',' && !inQuotes) { values.push(current.trim()); current = ''; }
        else { current += char; }
      }
      values.push(current.trim());
      return headers.reduce((obj, h, i) => ({ ...obj, [h]: values[i] || '' }), {});
    }),
  };
}

// Like parseCSV but returns rows as arrays of values (indexed by column position).
// Used by ImportModal's column-mapping UI.
//
// A real RFC 4180 reader, because Excel's "Save as CSV" produces all three things a
// split-on-newline parser gets wrong: a byte-order mark ahead of the first header (so
// "Customer Name" fails to auto-map), a line break inside a quoted cell (Alt+Enter in a
// notes column, which split one row into two), and "" for a literal quote. Rows with no
// values at all — Excel pads to the used range — are dropped.
export function parseCSVRaw(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const records = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); records.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); records.push(row); }
  const clean = records
    .map(r => r.map(v => v.trim()))
    .filter(r => r.some(Boolean));
  const [headers = [], ...rows] = clean;
  return { headers, rows };
}