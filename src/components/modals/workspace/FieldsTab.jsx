import { useState } from 'react';
import { parseCustomFieldDefs } from '../../../lib/utils';
import { setFieldLabel, setFieldKey, fieldsPatch } from '../../../lib/workspaceSettings';

export default function FieldsTab({ client, onSave }) {
  const [defs, setDefs] = useState(() => parseCustomFieldDefs(client.custom_field_definitions));

  return (
    <div>
      <div className="ws-hint">
        These appear on every contact sidebar. Keys become template variables: <code className="ws-code">{'{{key}}'}</code>
      </div>
      {defs.length === 0 && <div className="ws-hint">No custom fields yet.</div>}
      <div className="ws-rows">
        {defs.map((def, i) => (
          <div key={i} className="ws-field-row">
            <input type="text" className="ws-input" value={def.label} onChange={e => setDefs(d => setFieldLabel(d, i, e.target.value))} placeholder="Label (e.g. Acreage)" />
            <input type="text" className="ws-input ws-mono" value={def.key} onChange={e => setDefs(d => setFieldKey(d, i, e.target.value))} placeholder="key_name" />
            <button type="button" className="btn-small btn-danger" aria-label="Remove field" onClick={() => setDefs(d => d.filter((_, idx) => idx !== i))}>×</button>
          </div>
        ))}
      </div>
      <div className="ws-actions">
        <button type="button" className="btn-small" onClick={() => setDefs(d => [...d, { key: '', label: '' }])}>+ Add Field</button>
        <button type="button" className="btn-small btn-primary" onClick={() => onSave(fieldsPatch(defs))}>Save Fields</button>
      </div>
    </div>
  );
}
