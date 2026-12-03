import { supabase } from './supabase';

// "Where to Be": upcoming events for a workspace (db/20261203_where_to_be.sql). A weekly
// Claude routine writes the rows through a feed token; the app only reads them and hides
// the ones a member marks "not for us". Hidden rows stay in the table so the routine sees
// them and doesn't add them back. `confirmed = false` marks a lead the routine saw only in a
// search result, not on the event's own page (db/20261203_where_to_be_unconfirmed.sql).
// Members mark themselves Going (event_going, one row per person, db/20261203_event_going.sql);
// the routine sees the count as a taste signal.

export const EVENT_WINDOW_DAYS = 21;

// Events that haven't ended yet, through the next EVENT_WINDOW_DAYS days, soonest first. An
// event with no end time counts as over 3 hours after it starts. `hidden` picks the list:
// false for the card, true for its "Hidden" section (so a hide can be undone later).
export async function fetchUpcomingEvents(clientId, { hidden = false, now = new Date() } = {}) {
  const nowIso = now.toISOString();
  const recent = new Date(now.getTime() - 3 * 3600000).toISOString();
  const to = new Date(now.getTime() + EVENT_WINDOW_DAYS * 86400000).toISOString();
  const { data, error } = await supabase
    .from('events')
    .select('id,title,starts_at,ends_at,host,venue,url,why,confirmed,last_seen_at')
    .eq('client_id', clientId)
    .eq('hidden', hidden)
    .or(`ends_at.gte.${nowIso},and(ends_at.is.null,starts_at.gte.${recent})`)
    .lte('starts_at', to)
    .order('starts_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

// event id -> [user_id, ...] for who's going to each of these events.
export async function fetchGoing(eventIds) {
  const going = new Map();
  if (!eventIds.length) return going;
  const { data, error } = await supabase.from('event_going').select('event_id,user_id').in('event_id', eventIds);
  if (error) throw error;
  for (const g of data || []) {
    if (!going.has(g.event_id)) going.set(g.event_id, []);
    going.get(g.event_id).push(g.user_id);
  }
  return going;
}

export async function setGoing(eventId, userId, going) {
  const q = going
    ? supabase.from('event_going').insert({ event_id: eventId, user_id: userId })
    : supabase.from('event_going').delete().eq('event_id', eventId).eq('user_id', userId);
  const { error } = await q;
  if (error && error.code !== '23505') throw error; // already going: fine
}

// "Alex is going", "You and Alex are going", "You, Alex and 2 others are going".
export function goingLabel(userIds, me, names) {
  if (!userIds?.length) return '';
  const others = userIds.filter(id => id !== me).map(id => names.get(id) || 'a teammate');
  const who = userIds.includes(me) ? ['You', ...others] : others;
  const list = who.length <= 2 ? who.join(' and ')
    : who.length === 3 ? `${who[0]}, ${who[1]} and ${who[2]}`
    : `${who[0]}, ${who[1]} and ${who.length - 2} others`;
  const plural = who.length > 1 || who[0] === 'You';
  return `${list} ${plural ? 'are' : 'is'} going`;
}

async function setHidden(id, hidden) {
  // RLS filters an update it refuses down to zero rows rather than erroring.
  const { data, error } = await supabase.from('events').update({ hidden }).eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('not allowed');
}

export const hideEvent = id => setHidden(id, true);
export const unhideEvent = id => setHidden(id, false);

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
