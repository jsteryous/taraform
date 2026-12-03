import { useState, useEffect, useCallback } from 'react';
import { MapPin, ExternalLink, Check, ThumbsDown, AlertTriangle, ChevronRight, ChevronDown } from 'lucide-react';
import {
  fetchUpcomingEvents, fetchGoing, setGoing, goingLabel, hideEvent, unhideEvent,
  groupEventsByDay, eventTime, EVENT_WINDOW_DAYS,
} from '../lib/events';
import { fetchAuthorNames } from '../lib/notes';

// Dashboard card: networking events worth showing up to in the next few weeks. A weekly
// Claude routine finds and writes them (lib/events.js). Each event has two controls:
// Going (per person, shows the team who'll be there) and Not for us (hides it for everyone,
// with an Undo until the card reloads). Hidden events that haven't happened yet stay listed
// under a collapsed "Hidden" section, so a plan change can bring one back. Both controls feed
// back into what the routine looks for.
export default function WhereToBeCard({ clientId, userId, refreshKey }) {
  const [events, setEvents]   = useState(null);
  const [going, setGoingMap]  = useState(new Map());
  const [names, setNames]     = useState(new Map());
  const [hidden, setHidden]   = useState(new Set()); // hidden this session, shown as "Undo"
  const [hiddenEvents, setHiddenEvents] = useState([]); // hidden before this load
  const [showHidden, setShowHidden]     = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  const load = useCallback(async (quiet) => {
    if (!clientId) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [evs, hid] = await Promise.all([
        fetchUpcomingEvents(clientId),
        fetchUpcomingEvents(clientId, { hidden: true }),
      ]);
      const [g, n] = await Promise.all([fetchGoing(evs.map(e => e.id)), fetchAuthorNames(clientId)]);
      setEvents(evs);
      setHiddenEvents(hid);
      setGoingMap(g);
      setNames(n);
      setHidden(new Set());
    } catch (e) {
      console.error('where to be load error:', e);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => { load(false); }, [load]);
  useEffect(() => { if (refreshKey) load(true); }, [refreshKey, load]);

  async function toggleGoing(id) {
    const before = going;
    const list = going.get(id) || [];
    const on = !list.includes(userId);
    setGoingMap(new Map(going).set(id, on ? [...list, userId] : list.filter(u => u !== userId)));
    try {
      await setGoing(id, userId, on);
    } catch (e) {
      console.error('going error:', e);
      setGoingMap(before);
      setError(`Couldn't save that: ${e.message}`);
    }
  }

  async function hide(id, undo) {
    const flip = s => { const n = new Set(s); undo ? n.delete(id) : n.add(id); return n; };
    setHidden(flip);
    try {
      await (undo ? unhideEvent(id) : hideEvent(id));
    } catch (e) {
      console.error('hide event error:', e);
      setHidden(s => { const n = new Set(s); undo ? n.add(id) : n.delete(id); return n; });
      setError(`Couldn't ${undo ? 'restore' : 'hide'} that event: ${e.message}`);
    }
  }

  async function unhide(ev) {
    setHiddenEvents(list => list.filter(e => e.id !== ev.id));
    setEvents(list => [...list, ev].sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
    try {
      await unhideEvent(ev.id);
    } catch (e) {
      console.error('unhide event error:', e);
      setEvents(list => list.filter(x => x.id !== ev.id));
      setHiddenEvents(list => [...list, ev].sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
      setError(`Couldn't restore that event: ${e.message}`);
    }
  }

  const days = events ? groupEventsByDay(events) : [];
  const hiddenDays = groupEventsByDay(hiddenEvents);

  return (
    <div className="dash-card">
      <div className="dash-section-title"><MapPin size={13} /> Where to Be</div>
      {loading && <div className="outreach-muted">Loading…</div>}
      {error && <div className="outreach-error">{error}</div>}
      {!loading && events && events.length === 0 && (
        <div className="outreach-muted">
          Nothing on the list for the next {EVENT_WINDOW_DAYS / 7} weeks yet. New events are added every Sunday.
        </div>
      )}
      {days.map(day => (
        <div key={day.key} className="wtb-day">
          <div className="wtb-day-label">{day.label}</div>
          {day.events.map(e => {
            if (hidden.has(e.id)) {
              return (
                <div key={e.id} className="wtb-event wtb-hidden">
                  Hid “{e.title}” for everyone.{' '}
                  <button type="button" className="wtb-undo" onClick={() => hide(e.id, true)}>Undo</button>
                </div>
              );
            }
            const who = going.get(e.id) || [];
            const mine = who.includes(userId);
            return (
              <div key={e.id} className={`wtb-event${mine ? ' wtb-mine' : ''}`}>
                <a className="wtb-title" href={e.url} target="_blank" rel="noopener noreferrer">
                  {e.title} <ExternalLink size={11} />
                </a>
                <div className="wtb-meta">
                  {eventTime(e)}{e.host ? ` · ${e.host}` : ''}{e.venue ? ` · ${e.venue}` : ''}
                </div>
                {e.confirmed === false && (
                  <div className="wtb-unconfirmed" title="Found in a search result, not on the event's own page">
                    <AlertTriangle size={11} /> Unconfirmed — check the date before going
                  </div>
                )}
                {e.why && <div className="wtb-why">{e.why}</div>}
                <div className="wtb-actions">
                  <button type="button" className={`wtb-going${mine ? ' on' : ''}`} aria-pressed={mine}
                    onClick={() => toggleGoing(e.id)}>
                    <Check size={12} /> Going
                  </button>
                  <button type="button" className="wtb-nope" title="Not for us — hide for everyone"
                    aria-label="Not for us — hide for everyone" onClick={() => hide(e.id, false)}>
                    <ThumbsDown size={12} />
                  </button>
                  {who.length > 0 && <span className="wtb-who">{goingLabel(who, userId, names)}</span>}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {hiddenEvents.length > 0 && (
        <div className="wtb-hidden-section">
          <button type="button" className="wtb-hidden-toggle" aria-expanded={showHidden}
            onClick={() => setShowHidden(v => !v)}>
            {showHidden ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            Hidden ({hiddenEvents.length})
          </button>
          {showHidden && hiddenDays.map(day => day.events.map(e => (
            <div key={e.id} className="wtb-hidden-row">
              <div className="wtb-hidden-text">
                <a className="wtb-hidden-title" href={e.url} target="_blank" rel="noopener noreferrer">{e.title}</a>
                <div className="wtb-meta">{day.label} · {eventTime(e)}</div>
              </div>
              <button type="button" className="wtb-undo" onClick={() => unhide(e)}>Unhide</button>
            </div>
          )))}
        </div>
      )}
    </div>
  );
}
