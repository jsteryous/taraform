import { useState, useRef } from 'react';
import { FileText } from 'lucide-react';
import Modal from '../../shared/Modal';
import { useApp } from '../../../context/AppContext';
import { resolveConfig } from '../../../lib/clientConfig';
import { parseCustomFieldDefs, parseCSVRaw } from '../../../lib/utils';
import { buildLookupMaps } from '../../../lib/dedup';
import { fetchDedupIndex, insertContacts, addPhones } from '../../../lib/contacts';
import { autoMap, autoMapCustomFields, buildImportContacts, planLandImport } from '../../../lib/landImport';
import ColumnMapStep from './ColumnMapStep';
import ImportPreviewStep from './ImportPreviewStep';

// A land list: one owner per row. Upload -> map columns -> preview (add / add phones /
// skip) -> import. The rules are lib/landImport.js; this holds the steps' state and
// carries the plan out through lib/contacts.js.
export default function LandImportModal({ open, onClose }) {
  const { setContacts, currentClientId, currentClient, user, showToast } = useApp();
  const [step, setStep]       = useState('upload'); // upload | map | preview
  const [headers, setHeaders] = useState([]);
  const [rows, setRows]       = useState([]);
  const [mapping, setMapping] = useState({});
  const [customMapping, setCustomMapping] = useState({}); // { fieldKey: colIndex }
  const [extraMappings, setExtraMappings] = useState([]); // [{ label, colIndex }]
  const [preview, setPreview] = useState(null);           // { toAdd, toUpdate, toSkip }
  const [importing, setImporting]   = useState(false);
  const [previewing, setPreviewing] = useState(false);    // loading the dedup index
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
      const parsed = parseCSVRaw(ev.target.result);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping(autoMap(parsed.headers));
      setCustomMapping(autoMapCustomFields(parsed.headers, fieldDefs));
      setStep('map');
    };
    reader.readAsText(file);
  }

  async function handlePreview() {
    const status = resolveConfig(currentClient).statuses[0]?.value || 'New Lead';
    const parsed = buildImportContacts({ headers, rows, mapping, customMapping, extraMappings, status });
    // Dedup against every contact in the workspace, fetched fresh — NOT `contacts` from
    // context, which is one page of the list (see fetchDedupIndex).
    setPreviewing(true);
    try {
      const maps = buildLookupMaps(await fetchDedupIndex(currentClientId));
      setPreview(planLandImport(parsed, maps));
      setStep('preview');
    } catch (e) {
      console.error('Import dedup index error:', e);
      showToast('Could not load existing contacts to check for duplicates — try again.', 'error');
    } finally {
      setPreviewing(false);
    }
  }

  async function handleImport() {
    if (!preview) return;
    setImporting(true);
    try {
      const { toAdd, toUpdate, toSkip } = preview;
      if (toAdd.length) {
        const saved = await insertContacts(toAdd, user.id, currentClientId);
        setContacts(prev => [...saved, ...prev]);
      }
      await Promise.all(toUpdate.map(async ({ existing, newPhones }) => {
        const phones = await addPhones(existing, newPhones);
        setContacts(prev => prev.map(c => (c.id === existing.id ? { ...c, phones } : c)));
      }));
      showToast(`✓ ${toAdd.length} added · ${toUpdate.length} updated · ${toSkip.length} skipped`);
      handleClose();
    } catch (err) {
      console.error('Import failed:', err);
      showToast(`Import failed: ${err?.message || err}`);
    } finally {
      setImporting(false);
    }
  }

  const title = step === 'upload' ? 'Import CSV' : step === 'map' ? 'Map Columns' : 'Import Preview';
  const footer = step === 'map' ? (
    <><button onClick={reset}>← Back</button><button className="btn-primary" onClick={handlePreview} disabled={previewing}>{previewing ? 'Checking duplicates…' : 'Preview Import →'}</button></>
  ) : step === 'preview' ? (
    <><button onClick={() => setStep('map')}>← Back</button><button className="btn-primary" onClick={handleImport} disabled={importing}>{importing ? 'Importing…' : `Import ${preview.toAdd.length + preview.toUpdate.length} contacts`}</button></>
  ) : null;

  return (
    <Modal open={open} onClose={handleClose} title={title} width="620px" footer={footer}>
      {step === 'upload' && (
        <div className="import-upload">
          <FileText size={48} strokeWidth={1.5} className="import-upload-icon" />
          <p className="import-upload-text">Upload a CSV file. Column headers will be auto-detected where possible.</p>
          <input ref={fileRef} type="file" accept=".csv" onChange={handleFile} hidden />
          <button className="btn-primary" onClick={() => fileRef.current.click()}>Choose CSV File</button>
        </div>
      )}
      {step === 'map' && (
        <ColumnMapStep
          headers={headers} rows={rows} fieldDefs={fieldDefs}
          mapping={mapping} setMapping={setMapping}
          customMapping={customMapping} setCustomMapping={setCustomMapping}
          extraMappings={extraMappings} setExtraMappings={setExtraMappings}
        />
      )}
      {step === 'preview' && preview && <ImportPreviewStep preview={preview} />}
    </Modal>
  );
}
