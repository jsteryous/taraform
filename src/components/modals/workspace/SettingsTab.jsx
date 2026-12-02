import { useState } from 'react';
import { PRESET_TYPES } from '../../../lib/clientConfig';
import {
  ALL_TABS, TAB_LABELS, ALL_FIELDS, FIELD_LABELS, ALL_COLUMNS, COLUMN_LABELS,
  settingsFrom, presetSettings, toggle, togglePill, settingsPatch,
} from '../../../lib/workspaceSettings';
import Chip from './Chip';

export default function SettingsTab({ client, onSave }) {
  const [s, setS] = useState(() => settingsFrom(client));
  const set = patch => setS(prev => ({ ...prev, ...patch }));
  const setStatus = (i, patch) => set({ statuses: s.statuses.map((st, idx) => (idx === i ? { ...st, ...patch } : st)) });

  return (
    <div className="ws-form">
      <Section title="Load Preset">
        <div className="ws-chips">
          {PRESET_TYPES.map(p => (
            <Chip key={p.value} active={s.type === p.value} label={p.label} onChange={() => setS(presetSettings(p.value, s))} />
          ))}
        </div>
      </Section>

      <Section title="Basic Info">
        <div className="ws-two">
          <div className="form-group ws-flush">
            <label>Client Name</label>
            <input type="text" className="ws-input" value={s.name} onChange={e => set({ name: e.target.value })} />
          </div>
          <div className="form-group ws-flush">
            <label>Contact Term</label>
            <input type="text" className="ws-input" value={s.term} onChange={e => set({ term: e.target.value })} placeholder="Contact / Customer / Lead" />
          </div>
        </div>
      </Section>

      <Section title="Status Options">
        <div className="ws-rows">
          {s.statuses.map((st, i) => (
            <div key={i} className="ws-status-row">
              <input type="text" className="ws-input" value={st.value} onChange={e => setStatus(i, { value: e.target.value })} />
              <input type="color" className="ws-color" value={st.color} onChange={e => setStatus(i, { color: e.target.value })} aria-label={`${st.value} colour`} />
              <button type="button" className="btn-small btn-danger" aria-label={`Remove ${st.value}`}
                onClick={() => set({ statuses: s.statuses.filter((_, idx) => idx !== i) })}>×</button>
            </div>
          ))}
          <button type="button" className="btn-small ws-start" onClick={() => set({ statuses: [...s.statuses, { value: 'New Status', color: '#6b7280' }] })}>+ Add Status</button>
        </div>
      </Section>

      <Section title="Stats Bar" hint="Which counts show at the top of the list.">
        <div className="ws-chips">
          <Chip active={s.pills.some(p => p.status === null)} label="Total" onChange={() => set({ pills: togglePill(s.pills, null, s.statuses) })} />
          {s.statuses.map(st => (
            <Chip key={st.value} active={s.pills.some(p => p.status === st.value)} label={st.value} color={st.color}
              onChange={() => set({ pills: togglePill(s.pills, st.value, s.statuses) })} />
          ))}
        </div>
      </Section>

      <ChipSection title="Contact Detail Tabs" all={ALL_TABS} labels={TAB_LABELS} on={s.tabs} onToggle={t => set({ tabs: toggle(s.tabs, t) })} />
      <ChipSection title="Sidebar Fields" all={ALL_FIELDS} labels={FIELD_LABELS} on={s.fields} onToggle={f => set({ fields: toggle(s.fields, f) })} />
      <ChipSection title="List Columns" all={ALL_COLUMNS} labels={COLUMN_LABELS} on={s.columns} onToggle={c => set({ columns: toggle(s.columns, c) })} />

      <button type="button" className="btn-primary ws-start" onClick={() => onSave(settingsPatch(s))}>Save Changes</button>
    </div>
  );
}

function Section({ title, hint, children }) {
  return (
    <div>
      <div className="ws-label">{title}</div>
      {hint && <div className="ws-hint">{hint}</div>}
      {children}
    </div>
  );
}

function ChipSection({ title, all, labels, on, onToggle }) {
  return (
    <Section title={title}>
      <div className="ws-chips">
        {all.map(k => <Chip key={k} active={on.includes(k)} label={labels[k]} onChange={() => onToggle(k)} />)}
      </div>
    </Section>
  );
}
