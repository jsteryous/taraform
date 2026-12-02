import { describe, it, expect } from 'vitest';
import { settingsFrom, presetSettings, toggle, togglePill, settingsPatch, setFieldLabel, setFieldKey, fieldsPatch } from './workspaceSettings';
import { BANKING_CONFIG } from './clientConfig';

describe('workspace settings', () => {
  it('loading a preset replaces the lists but keeps the name', () => {
    const s = presetSettings('banking', settingsFrom({ name: 'Mine', config: { type: 'land' } }));
    expect(s.name).toBe('Mine');
    expect(s.statuses).toBe(BANKING_CONFIG.statuses);
    expect(s.type).toBe('banking');
  });

  it('toggles list items and status pills', () => {
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
    const statuses = [{ value: 'Hot Lead', color: '#f00' }];
    expect(togglePill([], 'Hot Lead', statuses)).toEqual([{ label: 'hot lead', status: 'Hot Lead', color: '#f00' }]);
    expect(togglePill([], null, statuses)[0].label).toBe('total');
    expect(togglePill([{ status: null }], null, statuses)).toEqual([]);
  });

  it('saves a trimmed name and the plural term', () => {
    const p = settingsPatch({ ...settingsFrom({ name: ' X ' }), term: 'Lead' });
    expect(p.name).toBe('X');
    expect(p.config.terminology).toEqual({ contact: 'Lead', contacts: 'Leads' });
  });

  it('fills an empty key from the label, slugs a typed key, and saves only complete rows', () => {
    let defs = setFieldLabel([{ key: '', label: '' }], 0, 'Road Frontage');
    expect(defs[0].key).toBe('road_frontage');
    defs = setFieldLabel(defs, 0, 'Frontage');
    expect(defs[0].key).toBe('road_frontage');
    expect(setFieldKey(defs, 0, 'My Key!')[0].key).toBe('my_key');
    expect(fieldsPatch([...defs, { key: '', label: 'half' }]).custom_field_definitions).toHaveLength(1);
  });
});
