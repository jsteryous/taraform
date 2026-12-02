import { useApp } from '../../context/AppContext';
import { resolveConfig } from '../../lib/clientConfig';
import { useState, useEffect } from 'react';
import { countContacts } from '../../lib/contacts';

const pillStyle = { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-1) var(--space-3)', borderRadius: 'var(--radius)', cursor: 'pointer', border: '1px solid var(--border)', background: 'var(--surface)', transition: 'background 0.15s', fontFamily: 'inherit' };

// `companies` is the list's own companies filter (false | true | 'only'), so each pill
// counts exactly what its click would list.
export default function StatsBar({ onFilterStatus, companies = true }) {
  const { currentClient, currentClientId } = useApp();
  const cfg = resolveConfig(currentClient);
  // Only workspaces with companies have anything to hide; elsewhere every row is a person.
  const kind = cfg.companies ? companies : true;
  const [counts, setCounts] = useState({});
  const [totalCount, setTotalCount] = useState(null);

  useEffect(() => {
    if (!currentClientId) return;
    // Every pill counts CONTACTS in its status — the same set its click filters to.
    // (The 'offers' pill used to count contact_offers rows instead, which drifted:
    // an offer row stays forever, but the contact moves on to Offer Rejected/NFS,
    // UC, Dead/Pass … so the pill read 7 and the filtered list showed 3.)
    // countContacts runs the list's own query, so the companies filter applies to the
    // counts exactly as it does to the list.
    const pills = cfg.statsPills.filter(p => p.status !== null);
    Promise.all(
      pills.map(({ status, label }) =>
        countContacts(currentClientId, { statuses: [status], companies: kind }).then(count => ({ label, count }))
      )
    ).then(results => {
      const map = {};
      results.forEach(r => { map[r.label] = r.count; });
      setCounts(map);
    }).catch(() => {
      // silently ignore — counts stay at previous value
    });
    countContacts(currentClientId, { companies: kind }).then(setTotalCount).catch(() => {});
  }, [currentClientId, kind]); // eslint-disable-line

  const hover = {
    onMouseEnter: e => { e.currentTarget.style.background = 'var(--surface-hover)'; },
    onMouseLeave: e => { e.currentTarget.style.background = 'var(--surface)'; },
  };

  return (
    <div className="stats-row">
      {cfg.statsPills.map(({ label, status, color }) => {
        const count = status === null
          ? (totalCount ?? '…')
          : (counts[label] ?? '…');
        return (
          <button key={label}
            onClick={() => onFilterStatus(status)}
            aria-label={`Filter by ${label}: ${count}`}
            style={pillStyle} {...hover}
          >
            <span style={{ fontWeight: 700, fontSize: 'var(--text-base)', color }}>{count}</span>
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', fontFamily: 'var(--mono)' }}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
