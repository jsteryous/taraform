import { supabase } from './supabase';

// "Where to Be": upcoming events for a workspace (db/20261203_where_to_be.sql). A weekly
// Claude routine writes the rows through a feed token; the app only reads them and hides
// the ones a member marks "not for us". Hidden rows stay in the table so the routine sees
// them and doesn't add them back. `confirmed = false` marks a lead the routine saw only in a
// search result, not on the event's own page (db/20261203_where_to_be_unconfirmed.sql).

export const EVENT_WINDOW_DAYS = 21;

// Events that haven't ended yet (or started in the last 3 hours, when there's no end time),
// through the next EVENT_WINDOW_DAYS days, soonest first.
export async function fetchUpcomingEvents(clientId, now = new Date()) {
  const from = new Date(now.getTime() - 3 * 3600000).toISOString();
  const to = new Date(now.getTime() + EVENT_WINDOW_DAYS * 86400000).toISOString();
  const { data, error } = await supabase
    .from('events')
    .select('id,title,starts_at,ends_at,host,venue,url,why,confirmed,last_seen_at')
    .eq('client_id', clientId)
    .eq('hidden', false)
    .gte('starts_at', from)
    .lte('starts_at', to)
    .order('starts_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function hideEvent(id) {
  // RLS filters an update it refuses down to zero rows rather than erroring.
  const { data, error } = await supabase.from('events').update({ hidden: true }).eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('not allowed');
}

function dayKey(d) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

// Group events (already sorted by starts_at) into days, labelled Today / Tomorrow / "Tue, Dec 8"
// in the viewer's local time.
export function groupEventsByDay(events, now = new Date()) {
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const days = [];
  for (const e of events) {
    const start = new Date(e.starts_at);
    const key = dayKey(start);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      const label = key === today ? 'Today'
        : key === tomorrow ? 'Tomorrow'
        : start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      day = { key, label, events: [] };
      days.push(day);
    }
    day.events.push(e);
  }
  return days;
}

export function eventTime(e) {
  const fmt = d => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return e.ends_at ? `${fmt(e.starts_at)} – ${fmt(e.ends_at)}` : fmt(e.starts_at);
}
