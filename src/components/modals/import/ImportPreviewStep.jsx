// Step 3 of the land import: what will happen, before it happens.
const SHOWN = 5;

export default function ImportPreviewStep({ preview }) {
  const { toAdd, toUpdate, toSkip } = preview;
  return (
    <div>
      <div className="import-summary">
        {[
          { label: 'New contacts', count: toAdd.length, tone: 'add' },
          { label: 'Phone updates', count: toUpdate.length, tone: 'update' },
          { label: 'Skipped (dupes)', count: toSkip.length, tone: 'skip' },
        ].map(({ label, count, tone }) => (
          <div key={label} className="import-summary-card">
            <div className={`import-summary-num ${tone}`}>{count}</div>
            <div className="import-summary-label">{label}</div>
          </div>
        ))}
      </div>

      {toUpdate.length > 0 && (
        <PreviewList title="Phone updates" accent items={toUpdate}
          render={({ existing, newPhones }) => `${existing.firstName} ${existing.lastName} — adding ${newPhones.join(', ')}`} />
      )}
      {toSkip.length > 0 && (
        <PreviewList title="Skipped duplicates" items={toSkip}
          render={({ incoming }) => `${incoming.firstName} ${incoming.lastName} — already exists`} />
      )}
    </div>
  );
}

function PreviewList({ title, accent, items, render }) {
  return (
    <div className="import-section">
      <div className={`import-section-title${accent ? ' accent' : ''}`}>{title}</div>
      {items.slice(0, SHOWN).map((item, i) => <div key={i} className="import-preview-row">{render(item)}</div>)}
      {items.length > SHOWN && <div className="import-hint">+{items.length - SHOWN} more</div>}
    </div>
  );
}
