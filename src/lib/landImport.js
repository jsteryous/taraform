// The land CSV importer's rules, pure so they can be tested: guess which column is which,
// turn rows into contacts, and sort them against the existing corpus into add / update /
// skip. ImportModal's land screens (components/modals/import/) only render these and
// carry out the plan through lib/contacts.js. The banking importer is lib/bankingImport.js.
import { normalizeCounty, formatPhone, normalizePhone, fieldKey } from './utils';
import { findDuplicate } from './dedup';

export const CORE_FIELDS = ['firstName', 'lastName', 'phone', 'email', 'county', 'ownerAddress', 'propertyAddress', 'taxMapId', 'acreage'];
export const FIELD_LABELS = {
  firstName: 'First Name', lastName: 'Last Name', phone: 'Phone',
  email: 'Email', county: 'County', ownerAddress: 'Owner Address',
  propertyAddress: 'Property Address', taxMapId: 'Tax Map ID', acreage: 'Acreage',
};

// Header names seen in skip-trace exports first, then the plain ones.
const HEADER_GUESSES = {
  firstName:       ['first name fixed', 'matched first name', 'first name', 'firstname', 'first', 'fname', 'input first name'],
  lastName:        ['last name fixed', 'matched last name', 'last name', 'lastname', 'last', 'lname', 'input last name'],
  phone:           ['phone1', 'phone', 'phone number', 'cell', 'mobile', 'telephone'],
  email:           ['email1', 'email', 'email address', 'e-mail'],
  email2:          ['email2'],
  county:          ['input custom field 2', 'county'],
  taxMapId:        ['input custom field 1', 'tax map id', 'tax map', 'parcel id', 'parcel', 'pin', 'tax id'],
  ownerAddress:    ['confirmed mailing address', 'input mailing address', 'owner address', 'owner addr', 'mailing address', 'mailing'],
  propertyAddress: ['input property address', 'property address', 'property addr', 'situs', 'address'],
  acreage:         ['input custom field 3', 'acreage', 'acres'],
};

const lower = headers => headers.map(h => (h || '').toLowerCase().trim());

// { field: columnIndex } for every field whose header we recognise.
export function autoMap(headers) {
  const h = lower(headers);
  const mapping = {};
  for (const [field, candidates] of Object.entries(HEADER_GUESSES)) {
    for (const candidate of candidates) {
      const idx = h.indexOf(candidate);
      if (idx >= 0) { mapping[field] = idx; break; }
    }
  }
  return mapping;
}

// The workspace's custom fields, matched by label first, then by key.
export function autoMapCustomFields(headers, fieldDefs) {
  const h = lower(headers);
  const cm = {};
  for (const def of fieldDefs) {
    const byLabel = h.indexOf(def.label.toLowerCase());
    if (byLabel >= 0) { cm[def.key] = byLabel; continue; }
    const byKey = h.indexOf(def.key.toLowerCase());
    if (byKey >= 0) cm[def.key] = byKey;
  }
  return cm;
}

// Rows -> contacts. `status` is the workspace's first status (a land "New Lead" is not a
// status in every workspace). Rows with no name are dropped. Phones come from Phone1..7
// when the sheet has them (skip-trace exports), else from the mapped Phone column;
// mailing/property city, state and zip are appended to the mapped street line.
export function buildImportContacts({ headers, rows, mapping, customMapping = {}, extraMappings = [], status, now = new Date() }) {
  const h = lower(headers);
  const phoneIndices = [];
  for (let i = 1; i <= 7; i++) {
    const idx = h.indexOf(`phone${i}`);
    if (idx >= 0) phoneIndices.push(idx);
  }
  const first = (...names) => { for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; } return -1; };
  const mailing = [first('confirmed mailing city', 'input mailing city'), first('confirmed mailing state', 'input mailing state'), first('confirmed mailing zip', 'input mailing zip')];
  const property = [h.indexOf('input property city'), h.indexOf('input property state'), h.indexOf('input property zip')];

  const cell = (row, idx) => (idx === undefined || idx < 0 ? '' : (row[idx] || '').trim());
  const withCity = (row, street, [cityIdx, stateIdx, zipIdx]) => {
    if (!street || cityIdx < 0) return street;
    const city = cell(row, cityIdx);
    if (!city) return street;
    return `${street}, ${city}, ${cell(row, stateIdx)} ${cell(row, zipIdx)}`.trim().replace(/,\s*$/, '');
  };
  const stamp = now.toISOString();

  return rows.map(row => {
    const phones = phoneIndices.length
      ? [...new Set(phoneIndices.map(i => cell(row, i)).filter(Boolean).map(formatPhone))]
      : (cell(row, mapping.phone) ? [formatPhone(cell(row, mapping.phone))] : []);

    const customFields = {};
    for (const [key, idx] of Object.entries(customMapping)) {
      if (cell(row, idx)) customFields[key] = cell(row, idx);
    }
    for (const { label, colIndex } of extraMappings) {
      const key = fieldKey(label);
      if (key && cell(row, colIndex)) customFields[key] = cell(row, colIndex);
    }

    const propertyAddr = withCity(row, cell(row, mapping.propertyAddress), property);
    const taxMapId = cell(row, mapping.taxMapId);
    return {
      firstName: cell(row, mapping.firstName),
      lastName: cell(row, mapping.lastName),
      phones,
      email: cell(row, mapping.email) || cell(row, mapping.email2),
      county: normalizeCounty(cell(row, mapping.county)),
      ownerAddress: withCity(row, cell(row, mapping.ownerAddress), mailing),
      propertyAddresses: propertyAddr ? [propertyAddr] : [],
      taxMapIds: taxMapId ? [taxMapId] : [],
      acreage: cell(row, mapping.acreage),
      customFields,
      status,
      createdAt: stamp,
      updatedAt: stamp,
    };
  }).filter(c => c.firstName || c.lastName);
}

// Sort parsed contacts against the corpus (buildLookupMaps over fetchDedupIndex — never
// the loaded list page). A duplicate with phones we don't have becomes a phone update;
// one with nothing new is skipped. Phones are compared as digits, not formatted strings.
export function planLandImport(parsed, maps) {
  const toAdd = [], toUpdate = [], toSkip = [];
  for (const c of parsed) {
    const existing = findDuplicate(c, maps);
    if (!existing) { toAdd.push(c); continue; }
    const have = new Set((existing.phones || []).map(normalizePhone));
    const newPhones = c.phones.filter(p => p && !have.has(normalizePhone(p)));
    if (newPhones.length) toUpdate.push({ existing, newPhones });
    else toSkip.push({ incoming: c, existing });
  }
  return { toAdd, toUpdate, toSkip };
}
