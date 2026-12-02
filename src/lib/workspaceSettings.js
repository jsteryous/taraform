// Workspace settings (ManageClientsModal) as pure functions: what a preset loads, how the
// toggles change the lists, and the patch a save sends to updateClient. The components in
// components/modals/workspace/ hold the form state and call these.
import { LAND_CONFIG, RESTAURANT_CONFIG, GENERIC_CONFIG, BANKING_CONFIG, resolveConfig } from './clientConfig';
import { fieldKey } from './utils';

const PRESETS = { land: LAND_CONFIG, restaurant: RESTAURANT_CONFIG, generic: GENERIC_CONFIG, banking: BANKING_CONFIG };

export const ALL_TABS      = ['notes', 'offers'];
export const TAB_LABELS    = { notes: 'Notes & Activity', offers: 'Offers' };
export const ALL_FIELDS    = ['county', 'taxMapIds', 'acreage', 'ownerAddress', 'propertyAddresses'];
export const FIELD_LABELS  = { county: 'County', taxMapIds: 'Tax Map IDs', acreage: 'Acreage', ownerAddress: 'Owner Address', propertyAddresses: 'Property Addresses' };
export const ALL_COLUMNS   = ['name', 'phone', 'county', 'status'];
export const COLUMN_LABELS = { name: 'Name', phone: 'Phone', county: 'County', status: 'Status' };

// The editable settings, from the workspace as saved (or a preset's defaults).
export function settingsFrom(client) {
  const cfg = resolveConfig(client);
  return {
    type: client.config?.type || 'land',
    name: client.name || '',
    term: cfg.terminology?.contact || 'Contact',
    statuses: cfg.statuses,
    pills: cfg.statsPills,
    tabs: cfg.tabs,
    fields: cfg.visibleFields,
    columns: cfg.listColumns || ['name', 'phone', 'status'],
  };
}

// Loading a preset replaces everything but the name.
export function presetSettings(type, current) {
  const p = PRESETS[type] || PRESETS.generic;
  return {
    ...current, type,
    statuses: p.statuses, pills: p.statsPills, tabs: p.tabs,
    fields: p.visibleFields, columns: p.listColumns, term: p.terminology.contact,
  };
}

export function toggle(list, item) {
  return list.includes(item) ? list.filter(x => x !== item) : [...list, item];
}

// A stats pill per status (null = total), coloured like its status.
export function togglePill(pills, status, statuses) {
  if (pills.some(p => p.status === status)) return pills.filter(p => p.status !== status);
  const st = statuses.find(s => s.value === status);
  return [...pills, { label: status === null ? 'total' : status.toLowerCase(), status, color: st?.color || 'var(--text)' }];
}

export function settingsPatch(s) {
  return {
    name: s.name.trim(),
    config: {
      type: s.type,
      terminology: { contact: s.term, contacts: s.term + 's' },
      statuses: s.statuses, statsPills: s.pills, tabs: s.tabs, visibleFields: s.fields, listColumns: s.columns,
    },
  };
}

// Custom field rows: typing a label fills an empty key; a typed key is slugged.
export function setFieldLabel(defs, i, label) {
  return defs.map((d, idx) => (idx !== i ? d : { ...d, label, key: d.key || fieldKey(label) }));
}
export function setFieldKey(defs, i, key) {
  return defs.map((d, idx) => (idx !== i ? d : { ...d, key: fieldKey(key) }));
}
export function fieldsPatch(defs) {
  return { custom_field_definitions: defs.filter(d => d.key && d.label) };
}
