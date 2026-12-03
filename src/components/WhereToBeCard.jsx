import { useState, useEffect, useCallback } from 'react';
import { MapPin, ExternalLink, X, AlertTriangle } from 'lucide-react';
import { fetchUpcomingEvents, hideEvent, groupEventsByDay, eventTime, EVENT_WINDOW_DAYS } from '../lib/events';

// Dashboard card: networking events worth showing up to in the next few weeks. A weekly
// Claude routine finds and writes them (lib/events.js); this lists them and lets anyone in
// the workspace hide one that isn't worth the time, for everyone.
export default function WhereToBeCard({ clientId }) {
  const [events, setEvents]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  const load = useCallback(async () => {
    if (!clientId) return;
    setLoading(true);
    setError(null);
    try {
      setEvents(await fetchUpcomingEvents(clientId));
    } catch (e) {
      console.error('where to be load error:', e);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => { load(); }, [load]);

  async function hide(id) {
    const before = events;
    setEvents(evs => evs.filter(e => e.id !== id));
    try {
      await hideEvent(id);
    } catch (e) {
      console.error('hide event error:', e);
      setEvents(before);
      setError(`Couldn't hide that event: ${e.message}`);
    }
  }

  const days = events ? groupEventsByDay(events) : [];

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
          {day.events.map(e => (
            <div key={e.id} className="wtb-event">
              <div className="wtb-event-head">
                <a className="wtb-title" href={e.url} target="_blank" rel="noopener noreferrer">
                  {e.title} <ExternalLink size={11} />
                </a>
                <button type="button" className="wtb-hide" title="Not worth it — hide for everyone" onClick={() => hide(e.id)}>
                  <X size={13} />
                </button>
              </div>
              <div className="wtb-meta">
                {eventTime(e)}{e.host ? ` · ${e.host}` : ''}{e.venue ? ` · ${e.venue}` : ''}
              </div>
              {e.confirmed === false && (
                <div className="wtb-unconfirmed" title="Found in a search result, not on the event's own page">
                  <AlertTriangle size={11} /> Unconfirmed — check the date before going
                </div>
              )}
              {e.why && <div className="wtb-why">{e.why}</div>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
