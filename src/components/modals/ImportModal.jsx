import { resolveConfig } from '../../lib/clientConfig';
import { useState, useRef } from 'react';
import Modal from '../shared/Modal';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { normalizeCounty, mapDbContact, formatPhone, normalizePhone, parseCustomFieldDefs, parseCSVRaw } from '../../lib/utils';
import { buildLookupMaps, findDuplicate } from '../../lib/dedup';
import { fetchDedupIndex } from '../../lib/contacts';
import { FileText } from 'lucide-react';
import BankingImportModal from './BankingImportModal';

const CORE_FIELDS = ['firstName','lastName','phone','email','county','ownerAddress','propertyAddress','taxMapId','acreage'];
const FIELD_LABELS = {
  firstName: 'First Name', lastName: 'Last Name', phone: 'Phone',
  email: 'Email', county: 'County', ownerAddress: 'Owner Address',
  propertyAddress: 'Property Address', taxMapId: 'Tax Map ID', acreage: 'Acreage',
};

function autoMap(headers) {
  const mapping = {};
  const h = headers.map(h => h.toLowerCase().trim());
  const tries = {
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
  for (const [field, candidates] of Object.entries(tries)) {
    for (const candidate of candidates) {
      const idx = h.indexOf(candidate);
      if (idx >= 0) { mapping[field] = idx; break; }
    }
  }
  return mapping;
}

function autoMapCustomFields(headers, fieldDefs) {
  const h = headers.map(h => h.toLowerCase().trim());
  const cm = {};
  for (const def of fieldDefs) {
    const byLabel = h.indexOf(def.label.toLowerCase());
    if (byLabel >= 0) { cm[def.key] = byLabel; continue; }
    const byKey = h.indexOf(def.key.toLowerCase());
    if (byKey >= 0) { cm[def.key] = byKey; }
  }
  return cm;
}

// buildLookupMaps / findDuplicate live in src/lib/dedup.js so they can be unit-tested.

// A workspace with companies (banking) imports relationship sheets — person, company,
// note per row — which is a different shape from a land list, so it gets its own screen.
export default function ImportModal(props) {
  const { currentClient } = useApp();
  return resolveConfig(currentClient).companies
    ? <BankingImportModal {...props} />
    : <LandImportModal {...props} />;
}

function LandImportModal({ open, onClose }) {
  const { setContacts, currentClientId, currentClient, user, showToast } = useApp();
  const [step, setStep]       = useState('upload'); // upload | map | preview | importing
  const [headers, setHeaders] = useState([]);
  const [rows, setRows]       = useState([]);
  const [mapping, setMapping] = useState({});
  const [customMapping, setCustomMapping] = useState({}); // { fieldKey: colIndex }
  const [extraMappings, setExtraMappings] = useState([]); // [{ label, colIndex }]
  const [preview, setPreview] = useState(null); // { toAdd, toUpdate, toSkip }
  const [importing, setImporting] = useState(false);
  const [previewing, setPreviewing] = useState(false); // loading the dedup index
  const fileRef = useRef(null);

  const fieldDefs = parseCustomFieldDefs(currentClient?.custom_field_definitions);

  function reset() {
    setStep('upload'); setHeaders([]); setRows([]); setMapping({});
    setCustomMapping({}); setExtraMappings([]); setPreview(null);
  }

  function handleClose() { reset(); onClose(); }

  function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const { headers, rows } = parseCSVRaw(ev.target.result);
      setHeaders(headers);
      setRows(rows);
      setMapping(autoMap(headers));
      setCustomMapping(autoMapCustomFields(headers, fieldDefs));
      setStep('map');
    };
    reader.readAsText(file);
  }

  function buildContacts() {
    // Find all phone column indices (Phone1 through Phone7)
    const phoneIndices = [];
    for (let i = 1; i <= 7; i++) {
      const idx = headers.map(h => h.toLowerCase().trim()).indexOf(`phone${i}`);
      if (idx >= 0) phoneIndices.push(idx);
    }
    // Find city/state/zip columns for address assembly
    const h = headers.map(h => h.toLowerCase().trim());
    const mailingCityIdx  = h.indexOf('confirmed mailing city')  >= 0 ? h.indexOf('confirmed mailing city')  : h.indexOf('input mailing city');
    const mailingStateIdx = h.indexOf('confirmed mailing state') >= 0 ? h.indexOf('confirmed mailing state') : h.indexOf('input mailing state');
    const mailingZipIdx   = h.indexOf('confirmed mailing zip')   >= 0 ? h.indexOf('confirmed mailing zip')   : h.indexOf('input mailing zip');
    const propCityIdx     = h.indexOf('input property city');
    const propStateIdx    = h.indexOf('input property state');
    const propZipIdx      = h.indexOf('input property zip');

    // All column indices already claimed by core + custom mappings
    const claimedIndices = new Set([
      ...Object.values(mapping).filter(v => v !== undefined),
      ...Object.values(customMapping).filter(v => v !== undefined),
      // Also claim the implicit columns so they don't get captured as remaining
      ...phoneIndices,
      ...[mailingCityIdx, mailingStateIdx, mailingZipIdx, propCityIdx, propStateIdx, propZipIdx].filter(i => i >= 0),
    ]);

    return rows.map(row => {
      // Collect all non-empty phones, deduplicate
      let phones = [];
      if (phoneIndices.length > 0) {
        phones = [...new Set(
          phoneIndices.map(i => (row[i] || '').trim()).filter(Boolean).map(formatPhone)
        )];
      } else if (mapping.phone !== undefined && row[mapping.phone]) {
        phones = [formatPhone(row[mapping.phone].trim())];
      }

      // Assemble owner address
      let ownerAddress = mapping.ownerAddress !== undefined ? (row[mapping.ownerAddress] || '').trim() : '';
      if (ownerAddress && mailingCityIdx >= 0) {
        const city  = (row[mailingCityIdx]  || '').trim();
        const state = (row[mailingStateIdx] || '').trim();
        const zip   = (row[mailingZipIdx]   || '').trim();
        if (city) ownerAddress = `${ownerAddress}, ${city}, ${state} ${zip}`.trim().replace(/,\s*$/, '');
      }

      // Assemble property address
      let propertyAddr = mapping.propertyAddress !== undefined ? (row[mapping.propertyAddress] || '').trim() : '';
      if (propertyAddr && propCityIdx >= 0) {
        const city  = (row[propCityIdx]  || '').trim();
        const state = (row[propStateIdx] || '').trim();
        const zip   = (row[propZipIdx]   || '').trim();
        if (city) propertyAddr = `${propertyAddr}, ${city}, ${state} ${zip}`.trim().replace(/,\s*$/, '');
      }

      const acreage = mapping.acreage !== undefined ? (row[mapping.acreage] || '').trim() : '';

      // Build custom fields from client definitions
      const customFields = {};
      for (const [key, idx] of Object.entries(customMapping)) {
        if (idx !== undefined && (row[idx] || '').trim()) {
          customFields[key] = row[idx].trim();
        }
      }

      // Extra manually-added field mappings
      for (const { label, colIndex } of extraMappings) {
        if (colIndex !== undefined && (row[colIndex] || '').trim()) {
          const key = label.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
          if (key) customFields[key] = row[colIndex].trim();
        }
      }

      return {
        firstName:         mapping.firstName !== undefined ? (row[mapping.firstName] || '').trim() : '',
        lastName:          mapping.lastName  !== undefined ? (row[mapping.lastName]  || '').trim() : '',
        phones,
        email:             (() => {
                           const e1 = mapping.email  !== undefined ? (row[mapping.email]  || '').trim() : '';
                           const e2 = mapping.email2 !== undefined ? (row[mapping.email2] || '').trim() : '';
                           return e1 || e2;
                         })(),
        county:            normalizeCounty(mapping.county !== undefined ? (row[mapping.county] || '').trim() : ''),
        ownerAddress,
        propertyAddresses: propertyAddr ? [propertyAddr] : [],
        taxMapIds:         mapping.taxMapId !== undefined && row[mapping.taxMapId] ? [row[mapping.taxMapId].trim()] : [],
        acreage:           acreage || '',
        customFields,
        status: defaultStatus,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
    }).filter(c => c.firstName || c.lastName);
  }

  async function handlePreview() {
    // The workspace's first status, not a hard-coded land one: "New Lead" is not a
    // status at all in a banking workspace.
    const defaultStatus = resolveConfig(currentClient).statuses[0]?.value || 'New Lead';
    const parsed = buildContacts();
    // Dedup against every contact in the client, fetched fresh — NOT the `contacts` array
    // from context, which is one page of the list (see fetchDedupIndex). Scanning that
    // page compared each CSV row against ~50 contacts and imported the rest as new.
    let maps;
    setPreviewing(true);
    try {
      maps = buildLookupMaps(await fetchDedupIndex(currentClientId));
    } catch (e) {
      console.error('Import dedup index error:', e);
      showToast('Could not load existing contacts to check for duplicates — try again.', 'error');
      return;
    } finally {
      setPreviewing(false);
    }
    const toAdd = [], toUpdate = [], toSkip = [];
    for (const c of parsed) {
      const existing = findDuplicate(c, maps);
      if (!existing) {
        toAdd.push(c);
      } else {
        // Compare normalized digits, not formatted strings — "(864) 555-1234"
        // and "8645551234" are the same phone
        const existingNorm = new Set((existing.phones || []).map(normalizePhone));
        const newPhones = c.phones.filter(p => p && !existingNorm.has(normalizePhone(p)));
        if (newPhones.length > 0) {
          toUpdate.push({ existing, newPhones });
        } else {
          toSkip.push({ incoming: c, existing });
        }
      }
    }
    setPreview({ toAdd, toUpdate, toSkip });
    setStep('preview');
  }

  async function handleImport() {
    if (!preview) return;
    setImporting(true);
    try {
      const { toAdd, toUpdate } = preview;
      const CHUNK = 500;

      // Bulk insert new contacts in chunks of 500
      if (toAdd.length > 0) {
        const records = toAdd.map((c) => ({
          user_id: user.id,
          client_id: currentClientId,
          first_name: c.firstName,
          last_name: c.lastName,
          phones: c.phones,
          email: c.email || null,
          owner_address: c.ownerAddress,
          property_addresses: c.propertyAddresses,
          county: c.county,
          tax_map_ids: c.taxMapIds,
          acreage: c.acreage || null,
          status: c.status,
          custom_fields: c.customFields || {},
          created_at: c.createdAt,
          updated_at: c.updatedAt,
        }));

        let allInserted = [];
        for (let i = 0; i < records.length; i += CHUNK) {
          const { data, error } = await supabase
            .from('property_crm_contacts')
            .insert(records.slice(i, i + CHUNK))
            .select();
          if (error) {
            console.error('Import error — message:', error.message, 'code:', error.code, 'details:', error.details);
            console.error('Chunk start index:', i, 'sample:', JSON.stringify(records[i], null, 2));
            throw error;
          }
          allInserted = allInserted.concat(data || []);
        }
        setContacts(prev => [...allInserted.map(mapDbContact), ...prev]);
      }

      // Update phones on duplicates — all in parallel
      await Promise.all(toUpdate.map(async ({ existing, newPhones }) => {
        const merged = [...new Set([...(existing.phones || []), ...newPhones])];
        const { error } = await supabase
          .from('property_crm_contacts')
          .update({ phones: merged, updated_at: new Date().toISOString() })
          .eq('id', existing.id);
        if (error) throw error;
        setContacts(prev => prev.map(c => c.id === existing.id ? { ...c, phones: merged } : c));
      }));

      showToast(`✓ ${toAdd.length} added · ${toUpdate.length} updated · ${preview.toSkip.length} skipped`);
      handleClose();
    } catch (err) {
      console.error('Import failed:', err?.message, err?.code, err?.details, err?.hint);
      showToast(`Import failed: ${err?.message || err}`);
    } finally {
      setImporting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={step === 'upload' ? 'Import CSV' : step === 'map' ? 'Map Columns' : 'Import Preview'}
      width="620px"
      footer={
        step === 'map' ? (
          <><button onClick={reset}>← Back</button><button className="btn-primary" onClick={handlePreview} disabled={previewing}>{previewing ? 'Checking duplicates…' : 'Preview Import →'}</button></>
        ) : step === 'preview' ? (
          <><button onClick={() => setStep('map')}>← Back</button><button className="btn-primary" onClick={handleImport} disabled={importing}>{importing ? 'Importing…' : `Import ${preview.toAdd.length + preview.toUpdate.length} contacts`}</button></>
        ) : null
      }
    >
      {/* Step 1: Upload */}
      {step === 'upload' && (
        <div style={{ textAlign: 'center', padding: 'var(--space-8) var(--space-4)' }}>
          <div style={{ marginBottom: 'var(--space-4)', color: 'var(--text-muted)' }}><FileText size={48} strokeWidth={1.5} /></div>
          <p style={{ color: 'var(--text-muted)', marginBottom: 'var(--space-6)', fontSize: 'var(--text-base)' }}>
            Upload a CSV file. Column headers will be auto-detected where possible.
          </p>
          <input ref={fileRef} type="file" accept=".csv" onChange={handleFile} style={{ display: 'none' }} />
          <button className="btn-primary" onClick={() => fileRef.current.click()}>Choose CSV File</button>
        </div>
      )}

      {/* Step 2: Column mapping */}
      {step === 'map' && (
        <div>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginBottom: 'var(--space-5)' }}>
            {rows.length} rows detected. Map your CSV columns to Taraform fields.
          </p>

          {/* Core fields */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
            {CORE_FIELDS.map(field => (
              <div key={field} className="form-group">
                <label>{FIELD_LABELS[field]}</label>
                <select
                  value={mapping[field] !== undefined ? mapping[field] : ''}
                  onChange={e => setMapping(m => ({ ...m, [field]: e.target.value === '' ? undefined : parseInt(e.target.value) }))}
                >
                  <option value="">— Skip —</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i+1}`}</option>)}
                </select>
              </div>
            ))}
          </div>

          {/* Client custom fields */}
          {fieldDefs.length > 0 && (
            <div style={{ marginTop: 'var(--space-5)' }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 'var(--space-3)' }}>
                Custom Fields
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                {fieldDefs.map(def => (
                  <div key={def.key} className="form-group">
                    <label>{def.label}</label>
                    <select
                      value={customMapping[def.key] !== undefined ? customMapping[def.key] : ''}
                      onChange={e => setCustomMapping(m => ({ ...m, [def.key]: e.target.value === '' ? undefined : parseInt(e.target.value) }))}
                    >
                      <option value="">— Skip —</option>
                      {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i+1}`}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Extra ad-hoc field mappings */}
          <div style={{ marginTop: 'var(--space-5)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Additional Fields
              </div>
              <button
                style={{ fontSize: 'var(--text-sm)', padding: 'var(--space-1) var(--space-2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', cursor: 'pointer', color: 'var(--text-muted)' }}
                onClick={() => setExtraMappings(m => [...m, { label: '', colIndex: undefined }])}
              >
                + Add field
              </button>
            </div>
            {extraMappings.map((em, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 'var(--space-2)', marginBottom: 'var(--space-2)', alignItems: 'center' }}>
                <input
                  placeholder="Field name"
                  value={em.label}
                  onChange={e => setExtraMappings(m => m.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                  style={{ padding: 'var(--space-1) var(--space-2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
                />
                <select
                  value={em.colIndex !== undefined ? em.colIndex : ''}
                  onChange={e => setExtraMappings(m => m.map((x, j) => j === i ? { ...x, colIndex: e.target.value === '' ? undefined : parseInt(e.target.value) } : x))}
                  style={{ padding: 'var(--space-1) var(--space-2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
                >
                  <option value="">— Column —</option>
                  {headers.map((h, idx) => <option key={idx} value={idx}>{h || `Column ${idx+1}`}</option>)}
                </select>
                <button
                  onClick={() => setExtraMappings(m => m.filter((_, j) => j !== i))}
                  style={{ padding: 'var(--space-1) var(--space-2)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 'var(--text-md)', lineHeight: 1 }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          {/* Sample preview */}
          {rows.length > 0 && (
            <div style={{ marginTop: 'var(--space-5)', padding: 'var(--space-3)', background: 'var(--bg)', borderRadius: 'var(--radius)', fontSize: 'var(--text-sm)' }}>
              <div style={{ color: 'var(--text-muted)', marginBottom: 'var(--space-2)', fontWeight: 600 }}>Sample row:</div>
              {CORE_FIELDS.filter(f => mapping[f] !== undefined).map(f => (
                <div key={f} style={{ display: 'flex', gap: 'var(--space-2)', marginBottom: 'var(--space-1)' }}>
                  <span style={{ color: 'var(--text-muted)', minWidth: '130px' }}>{FIELD_LABELS[f]}:</span>
                  <span style={{ color: 'var(--text)' }}>{rows[0]?.[mapping[f]] || '—'}</span>
                </div>
              ))}
              {fieldDefs.filter(def => customMapping[def.key] !== undefined).map(def => (
                <div key={def.key} style={{ display: 'flex', gap: 'var(--space-2)', marginBottom: 'var(--space-1)' }}>
                  <span style={{ color: 'var(--text-muted)', minWidth: '130px' }}>{def.label}:</span>
                  <span style={{ color: 'var(--text)' }}>{rows[0]?.[customMapping[def.key]] || '—'}</span>
                </div>
              ))}
              {extraMappings.filter(em => em.label && em.colIndex !== undefined).map((em, i) => (
                <div key={i} style={{ display: 'flex', gap: 'var(--space-2)', marginBottom: 'var(--space-1)' }}>
                  <span style={{ color: 'var(--text-muted)', minWidth: '130px' }}>{em.label}:</span>
                  <span style={{ color: 'var(--text)' }}>{rows[0]?.[em.colIndex] || '—'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 3: Preview */}
      {step === 'preview' && preview && (
        <div>
          {/* Summary cards */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 'var(--space-3)', marginBottom: 'var(--space-6)' }}>
            {[
              { label: 'New contacts', count: preview.toAdd.length, color: 'var(--success)' },
              { label: 'Phone updates', count: preview.toUpdate.length, color: 'var(--accent)' },
              { label: 'Skipped (dupes)', count: preview.toSkip.length, color: 'var(--text-muted)' },
            ].map(({ label, count, color }) => (
              <div key={label} style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-3)', textAlign: 'center' }}>
                <div style={{ fontSize: '1.75rem', fontWeight: 700, color }}>{count}</div>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 'var(--space-1)' }}>{label}</div>
              </div>
            ))}
          </div>

          {/* Details */}
          {preview.toUpdate.length > 0 && (
            <div style={{ marginBottom: 'var(--space-4)' }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 'var(--space-2)' }}>Phone updates</div>
              {preview.toUpdate.slice(0, 5).map(({ existing, newPhones }, i) => (
                <div key={i} style={{ fontSize: 'var(--text-sm)', padding: 'var(--space-1) 0', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                  {existing.firstName} {existing.lastName} — adding {newPhones.join(', ')}
                </div>
              ))}
              {preview.toUpdate.length > 5 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 'var(--space-1)' }}>+{preview.toUpdate.length - 5} more</div>}
            </div>
          )}

          {preview.toSkip.length > 0 && (
            <div>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 'var(--space-2)' }}>Skipped duplicates</div>
              {preview.toSkip.slice(0, 5).map(({ incoming }, i) => (
                <div key={i} style={{ fontSize: 'var(--text-sm)', padding: 'var(--space-1) 0', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                  {incoming.firstName} {incoming.lastName} — already exists
                </div>
              ))}
              {preview.toSkip.length > 5 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 'var(--space-1)' }}>+{preview.toSkip.length - 5} more</div>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
