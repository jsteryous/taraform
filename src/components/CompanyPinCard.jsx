import { useState, useEffect } from 'react';
import { X, Navigation, Phone, ArrowRight, LocateFixed } from 'lucide-react';
import { fetchConnections, displayName } from '../lib/links';
import { fetchDueAmong } from '../lib/contacts';
import { milesBetween } from '../lib/visitDay';
import { directionsUrl, formatMiles, lastNoteLabel } from '../lib/geo';

const PEOPLE_SHOWN = 4;

// The card a pin opens on the company map: enough to decide whether to stop by — status,
// how far, when we last talked, who's there and who is due — with Directions and Call for
// the road. Opening the company itself is one more tap.
export default function CompanyPinCard({ company, clientId, followUp, color, here, onClose, onViewContact }) {
  const people = usePeople(company.id, clientId, followUp);
  const miles = here.pos ? milesBetween(here.pos, company) : null;
  const phone = company.phones?.[0];

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="pin-card" role="dialog" aria-label={displayName(company)}>
      <div className="pin-card-head">
        <button type="button" className="pin-card-name" onClick={() => onViewContact?.({ id: company.id })}>
          {displayName(company)}
        </button>
        <button type="button" className="pin-card-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>

      <div className="pin-card-meta">
        {company.status && (
          <span className="pin-card-status"><span className="company-map-dot" style={{ background: color }} />{company.status}</span>
        )}
        <Distance miles={miles} here={here} />
      </div>
      {company.address && <div className="pin-card-address">{company.address}</div>}
      <div className="pin-card-note">{lastNoteLabel(company.lastNoteAt)}</div>

      <People people={people} onViewContact={onViewContact} />

      <div className="pin-card-actions">
        <button type="button" className="btn-primary btn-small" onClick={() => onViewContact?.({ id: company.id })}>
          Open <ArrowRight size={13} />
        </button>
        <a className="btn-small" href={directionsUrl(company)} target="_blank" rel="noopener noreferrer">
          <Navigation size={13} /> Directions
        </a>
        {phone && <a className="btn-small" href={`tel:${phone}`}><Phone size={13} /> Call</a>}
      </div>
    </div>
  );
}

function Distance({ miles, here }) {
  if (miles != null) return <span className="pin-card-distance">{formatMiles(miles)} away</span>;
  if (here.state === 'locating') return <span className="pin-card-distance">Finding you…</span>;
  if (here.state === 'denied') return <span className="pin-card-distance" title="Allow location for this site in your browser settings">Location blocked</span>;
  if (here.state === 'unavailable') return null;
  return (
    <button type="button" className="pin-card-locate" onClick={here.locate}>
      <LocateFixed size={12} /> How far?
    </button>
  );
}

function People({ people, onViewContact }) {
  const [all, setAll] = useState(false);
  if (people.error) return <div className="pin-card-people outreach-error">Couldn&rsquo;t load people: {people.error}</div>;
  if (!people.list) return <div className="pin-card-people outreach-muted">Loading people…</div>;
  if (!people.list.length) return <div className="pin-card-people outreach-muted">No people linked yet</div>;
  const shown = all ? people.list : people.list.slice(0, PEOPLE_SHOWN);
  const due = people.list.filter(p => p.due).length;
  return (
    <div className="pin-card-people">
      <div className="pin-card-people-title">
        People{due > 0 && <span className="pin-card-due-count"> · {due} due</span>}
      </div>
      {shown.map(p => (
        <div key={p.id} className="pin-card-person">
          <button type="button" className="outreach-name" onClick={() => onViewContact?.({ id: p.id })}>{p.name}</button>
          {p.title && <span className="outreach-status">{p.title}</span>}
          {p.due && <span className="followup-due-badge">Due</span>}
        </div>
      ))}
      {people.list.length > PEOPLE_SHOWN && (
        <button type="button" className="pin-card-more" onClick={() => setAll(a => !a)}>
          {all ? 'Show fewer' : `+${people.list.length - PEOPLE_SHOWN} more`}
        </button>
      )}
    </div>
  );
}

// The company's people, due first. "Due" comes from the server (fetchDueAmong), the same
// facet as the follow-up queue, so the badge can't disagree with it.
function usePeople(companyId, clientId, followUp) {
  const [state, setState] = useState({ list: null, error: null });
  const fuKey = JSON.stringify(followUp || null);
  useEffect(() => {
    let live = true;
    setState({ list: null, error: null });
    (async () => {
      try {
        const links = (await fetchConnections({ id: companyId, kind: 'company' }))
          .filter(l => l.contact.kind !== 'company');
        const due = await fetchDueAmong(clientId, links.map(l => l.contact.id), followUp);
        const list = links
          .map(l => ({ id: l.contact.id, name: l.contact.name, title: l.title, due: due.has(l.contact.id) }))
          .sort((a, b) => Number(b.due) - Number(a.due));
        if (live) setState({ list, error: null });
      } catch (e) {
        console.error('pin card people error:', e);
        if (live) setState({ list: null, error: e.message });
      }
    })();
    return () => { live = false; };
  }, [companyId, clientId, fuKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

// Where the phone is, for distances. Asks the browser only when the person taps "How far?",
// or silently on open when they've already allowed this site. Straight-line, no routing.
export function useMyLocation() {
  const [state, setState] = useState(() => (typeof navigator !== 'undefined' && navigator.geolocation ? 'idle' : 'unavailable'));
  const [pos, setPos] = useState(null);

  function locate() {
    if (!navigator.geolocation) return;
    setState(s => (s === 'ok' ? s : 'locating'));
    navigator.geolocation.getCurrentPosition(
      p => { setPos({ geoLat: p.coords.latitude, geoLng: p.coords.longitude }); setState('ok'); },
      err => setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: false, maximumAge: 120000, timeout: 15000 },
    );
  }

  useEffect(() => {
    let live = true;
    navigator.permissions?.query({ name: 'geolocation' })
      .then(p => { if (live && p.state === 'granted') locate(); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  return { pos, state, locate };
}
