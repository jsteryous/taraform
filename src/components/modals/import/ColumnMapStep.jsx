import { X } from 'lucide-react';
import Select from '../../shared/Select';
import { CORE_FIELDS, FIELD_LABELS } from '../../../lib/landImport';

// Step 2 of the land import: which CSV column feeds which field. Indices are numbers in
// state and strings in <Select>; '' means skip.
export default function ColumnMapStep({ headers, rows, fieldDefs, mapping, setMapping, customMapping, setCustomMapping, extraMappings, setExtraMappings }) {
  const columns = headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }));
  const toSel = idx => (idx === undefined ? '' : String(idx));
  const fromSel = v => (v === '' || v == null ? undefined : parseInt(v, 10));
  const setExtra = (i, patch) => setExtraMappings(m => m.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const sample = rows[0] || [];
  const sampleRows = [
    ...CORE_FIELDS.filter(f => mapping[f] !== undefined).map(f => [FIELD_LABELS[f], sample[mapping[f]]]),
    ...fieldDefs.filter(d => customMapping[d.key] !== undefined).map(d => [d.label, sample[customMapping[d.key]]]),
    ...extraMappings.filter(em => em.label && em.colIndex !== undefined).map(em => [em.label, sample[em.colIndex]]),
  ];

  return (
    <div>
      <p className="import-hint">{rows.length} rows detected. Map your CSV columns to Taraform fields.</p>

      <div className="import-grid">
        {CORE_FIELDS.map(field => (
          <div key={field} className="form-group">
            <label>{FIELD_LABELS[field]}</label>
            <Select value={toSel(mapping[field])} options={columns} emptyLabel="— Skip —"
              onChange={v => setMapping(m => ({ ...m, [field]: fromSel(v) }))} />
          </div>
        ))}
      </div>

      {fieldDefs.length > 0 && (
        <div className="import-section">
          <div className="import-section-title">Custom Fields</div>
          <div className="import-grid">
            {fieldDefs.map(def => (
              <div key={def.key} className="form-group">
                <label>{def.label}</label>
                <Select value={toSel(customMapping[def.key])} options={columns} emptyLabel="— Skip —"
                  onChange={v => setCustomMapping(m => ({ ...m, [def.key]: fromSel(v) }))} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="import-section">
        <div className="import-section-head">
          <div className="import-section-title">Additional Fields</div>
          <button type="button" className="btn-small" onClick={() => setExtraMappings(m => [...m, { label: '', colIndex: undefined }])}>+ Add field</button>
        </div>
        {extraMappings.map((em, i) => (
          <div key={i} className="import-extra-row">
            <input type="text" className="ws-input" placeholder="Field name" value={em.label} onChange={e => setExtra(i, { label: e.target.value })} />
            <Select value={toSel(em.colIndex)} options={columns} emptyLabel="— Column —" onChange={v => setExtra(i, { colIndex: fromSel(v) })} />
            <button type="button" className="icon-btn" aria-label="Remove field" onClick={() => setExtraMappings(m => m.filter((_, j) => j !== i))}><X size={14} /></button>
          </div>
        ))}
      </div>

      {rows.length > 0 && sampleRows.length > 0 && (
        <div className="import-sample">
          <div className="import-sample-title">Sample row:</div>
          {sampleRows.map(([label, value], i) => (
            <div key={i} className="import-sample-row">
              <span className="import-sample-label">{label}:</span>
              <span>{value || '—'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
