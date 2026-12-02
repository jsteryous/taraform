import { describe, it, expect } from 'vitest';
import { autoMap, autoMapCustomFields, buildImportContacts, planLandImport } from './landImport';
import { buildLookupMaps } from './dedup';

// Made-up people: this repo is public.
const headers = ['First Name', 'Last Name', 'Phone1', 'Phone2', 'Input Mailing Address', 'Input Mailing City', 'Input Mailing State', 'Input Mailing Zip', 'Input Property Address', 'County', 'Tax Map ID', 'Acres', 'Road Frontage'];
const rows = [
  ['Pat', 'Rivers', '864-555-0101', '(864) 555-0101', '1 Oak St', 'Easley', 'SC', '29640', '9 Farm Rd', 'Pickens', 'P-1', '12.5', '300 ft'],
  ['', '', '864-555-0199', '', '', '', '', '', '', '', '', '', ''],
  ['Lee', 'Stone', '', '', '', '', '', '', '', 'Greenville County', 'G-7', '', ''],
];

describe('autoMap', () => {
  it('recognises common and skip-trace headers', () => {
    const m = autoMap(headers);
    expect(m).toMatchObject({ firstName: 0, lastName: 1, phone: 2, ownerAddress: 4, propertyAddress: 8, county: 9, taxMapId: 10, acreage: 11 });
  });
  it('matches custom fields by label, then key', () => {
    expect(autoMapCustomFields(headers, [{ key: 'frontage', label: 'Road Frontage' }, { key: 'acres', label: 'Size' }])).toEqual({ frontage: 12, acres: 11 });
  });
});

describe('buildImportContacts', () => {
  const build = extra => buildImportContacts({ headers, rows, mapping: autoMap(headers), status: 'New Lead', ...extra });

  // Regression: the status was read from a variable that only existed inside the preview
  // handler, so every land import crashed at "Preview Import" (Nov 13 – Dec 2, 2026).
  it('stamps every contact with the status it is given', () => {
    expect(build({ status: 'Target' }).every(c => c.status === 'Target')).toBe(true);
  });

  it('drops nameless rows, de-duplicates phones and assembles the mailing address', () => {
    const [pat, lee] = build();
    expect(build()).toHaveLength(2);
    expect(pat.phones).toHaveLength(1);
    expect(pat.ownerAddress).toBe('1 Oak St, Easley, SC 29640');
    expect(pat.propertyAddresses).toEqual(['9 Farm Rd']);
    expect(pat.taxMapIds).toEqual(['P-1']);
    expect(pat.acreage).toBe('12.5');
    expect(lee.county).not.toMatch(/county/i);
    expect(lee.phones).toEqual([]);
  });

  it('puts mapped custom and ad-hoc columns in customFields', () => {
    const [pat] = build({ customMapping: { frontage: 12 }, extraMappings: [{ label: 'Lot Note', colIndex: 9 }] });
    expect(pat.customFields).toEqual({ frontage: '300 ft', lot_note: 'Pickens' });
  });
});

describe('planLandImport', () => {
  const existing = [{ id: 1, firstName: 'Pat', lastName: 'Rivers', phones: ['8645550101'] }, { id: 2, firstName: 'Lee', lastName: 'Stone', phones: [] }];
  const maps = buildLookupMaps(existing);

  it('adds new people, adds only phones we lack, and skips the rest', () => {
    const plan = planLandImport([
      { firstName: 'Pat', lastName: 'Rivers', phones: ['(864) 555-0101'] },
      { firstName: 'Lee', lastName: 'Stone', phones: ['864-555-0177'] },
      { firstName: 'Sky', lastName: 'Moor', phones: [] },
    ], maps);
    expect(plan.toAdd.map(c => c.firstName)).toEqual(['Sky']);
    expect(plan.toUpdate).toEqual([{ existing: existing[1], newPhones: ['864-555-0177'] }]);
    expect(plan.toSkip.map(s => s.existing.id)).toEqual([1]);
  });
});
