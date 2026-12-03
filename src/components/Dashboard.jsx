import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { useApp, EMPTY_FILTERS } from '../context/AppContext';
import { resolveConfig } from '../lib/clientConfig';
import { summarizeNoteActivity } from '../lib/activityStats';
import { applyContactFilters, myFollowUps } from '../lib/contactFilters';
import { fetchNoteActivity } from '../lib/notes';
import { supabase } from '../lib/supabase';
import { ArrowLeft, CalendarClock } from 'lucide-react';
import OutreachCards from './OutreachCards';
import VisitDayCard from './VisitDayCard';
import WhereToBeCard from './WhereToBeCard';
// Lazy: the map library is only downloaded by workspaces that show the map.
const CompanyMap = lazy(() => import('./CompanyMap'));

// The dashboard is about the person looking at it, not the workspace: their follow-ups,
// ways in to people they're pursuing, and the notes they logged. The outreach cards need
// Connections data, so they show only where `connections` is on (banking); everything
// else is the same for every preset.
export default function Dashboard({ onClose, onViewContact }) {
  const { user, currentClientId, currentClient, setFilters, currentContact, settleSaves } = useApp();
  const cfg = resolveConfig(currentClient);
  const userId = user?.id;
  const [noteStats, setNoteStats]     = useState(null);
  const [noteLoading, setNoteLoading] = useState(true);
  const [noteError, setNoteError]     = useState(null);
  const [fuStats, setFuStats]         = useState(null);
  const [fuLoading, setFuLoading]     = useState(true);
  const [fuError, setFuError]         = useState(null);

  // My follow-ups due — the same filter pipeline as the list view (applyContactFilters
  // with the followUp facet from myFollowUps), so this count always equals what "Work the
  // queue" shows. Ordered most-neglected first: never-noted, then oldest last note.
  const loadFollowUps = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setFuLoading(true);
    setFuError(null);
    if (!currentClientId || !userId) { setFuLoading(false); return; }
    try {
      const followUp = myFollowUps(resolveConfig(currentClient).followUp, userId);
      let q = supabase.from('property_crm_contacts')
        .select('id,first_name,last_name,status,follow_up_on,last_note_at', { count: 'exact' })
        .eq('client_id', currentClientId)
        .order('last_note_at', { ascending: true, nullsFirst: true })
        .limit(10);
      q = applyContactFilters(q, { followUp });
      const { data, count, error } = await q;
      if (error) throw error;
      setFuStats({ count: count || 0, rows: data || [] });
    } catch (e) {
      console.error('loadFollowUps error:', e);
      setFuError(e.message);
    } finally {
      setFuLoading(false);
    }
  }, [currentClientId, currentClient, userId]);

  useEffect(() => {
    loadFollowUps();
  }, [loadFollowUps]);

  function workTheQueue() {
    // The queue is people only (applyContactFilters), so the default People filter matches it.
    setFilters({ ...EMPTY_FILTERS, followUp: myFollowUps(cfg.followUp, userId) });
    onClose();
  }

  // Notes I logged, bucketed today/7d/30d. One fetch covers all three windows.
  const loadNoteStats = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setNoteLoading(true);
    setNoteError(null);
    if (!currentClientId || !userId) { setNoteLoading(false); return; }
    try {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      setNoteStats(summarizeNoteActivity(await fetchNoteActivity(currentClientId, userId, since)));
    } catch (e) {
      console.error('loadNoteStats error:', e);
      setNoteError(e.message);
    } finally {
      setNoteLoading(false);
    }
  }, [currentClientId, userId]);

  useEffect(() => {
    loadNoteStats();
  }, [loadNoteStats]);

  // The contact overlay opens on top of the Dashboard without unmounting it, so nothing
  // above refetches when you come back. A contact edited there (status, Do Not Follow Up,
  // a note logged) would still show here until a page refresh. Reload quietly — no
  // "Loading…" flash — each time the overlay closes, after any save still in flight from
  // it has landed. The ref holds the latest loaders so this effect keys on the overlay alone.
  const [refreshKey, setRefreshKey] = useState(0);
  const loadersRef = useRef();
  loadersRef.current = { loadFollowUps, loadNoteStats, settleSaves };
  const overlayOpen = currentContact != null;
  const wasOpenRef = useRef(overlayOpen);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = overlayOpen;
    if (!wasOpen || overlayOpen) return;
    const { loadFollowUps, loadNoteStats, settleSaves } = loadersRef.current;
    settleSaves().then(() => {
      loadFollowUps({ quiet: true });
      loadNoteStats({ quiet: true });
      setRefreshKey(k => k + 1);
    });
  }, [overlayOpen]);

  const noun = n => (n !== 1 ? cfg.terminology.contacts : cfg.terminology.contact).toLowerCase();

  return (
    <div className={cfg.events ? 'dash dash-wide' : 'dash'}>
      <div className="dash-header">
        <button type="button" className="dash-back" onClick={onClose}><ArrowLeft size={14} /> Back</button>
        <h2 className="dash-title">Dashboard</h2>
        <span className="dash-user">{user?.email}</span>
      </div>

      <div className="dash-columns">
      <div className="dash-stack">

        {/* ── My activity (notes I logged) — first thing on the page ── */}
        <div className="dash-card">
          <div className="dash-section-title">My Activity — Notes Logged</div>
          {noteLoading && <div className="outreach-muted">Loading…</div>}
          {noteError && <div className="outreach-error">Failed to load activity: {noteError}</div>}
          {!noteLoading && noteStats && (
            <div className="dash-activity-grid">
              {[
                { key: 'today', label: 'Today' },
                { key: 'week',  label: '7 Days' },
                { key: 'month', label: '30 Days' },
              ].map(({ key, label }) => (
                <div key={key} className="dash-activity-stat">
                  <div className="dash-stat-label">{label}</div>
                  <div className="dash-stat-num">{noteStats[key].notes}</div>
                  <div className="dash-stat-sub">{noteStats[key].contacts} {noun(noteStats[key].contacts)}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── My follow-ups due ── */}
        <div className="dash-card">
          <div className="dash-card-head">
            <div className="dash-section-title"><CalendarClock size={13} /> My Follow-ups Due</div>
            {!fuLoading && fuStats?.count > 0 && (
              <button type="button" className="dash-cta" onClick={workTheQueue}>Work the queue →</button>
            )}
          </div>
          {fuLoading && <div className="outreach-muted">Loading…</div>}
          {fuError && <div className="outreach-error">Failed to load follow-ups: {fuError}</div>}
          {!fuLoading && fuStats && (
            fuStats.count === 0 ? (
              <div className="outreach-muted">You have nobody due for follow-up. Nice work.</div>
            ) : (
              <>
                <div className="dash-fu-total">
                  <span className="dash-stat-num dash-stat-num-warn">{fuStats.count}</span>
                  <span className="dash-stat-sub">of your {noun(fuStats.count)} due — most neglected first</span>
                </div>
                <div className="dash-fu-row dash-fu-headrow">
                  <span>{cfg.terminology.contact}</span><span>Status</span><span>Due / Last Note</span>
                </div>
                {fuStats.rows.map(r => {
                  const name = `${r.first_name || ''} ${r.last_name || ''}`.trim() || '—';
                  const lastNote = r.last_note_at
                    ? `${Math.floor((Date.now() - new Date(r.last_note_at)) / 86400000)}d ago`
                    : 'Never';
                  return (
                    <div key={r.id} className="dash-fu-row">
                      <span>
                        <button type="button" className="outreach-name" onClick={() => onViewContact?.({ id: r.id })}>{name}</button>
                      </span>
                      <span className="dash-fu-status">{r.status || '—'}</span>
                      <span className="dash-fu-when">
                        {r.follow_up_on ? `due ${new Date(r.follow_up_on + 'T00:00:00').toLocaleDateString()}` : lastNote}
                      </span>
                    </div>
                  );
                })}
                {fuStats.count > fuStats.rows.length && (
                  <div className="outreach-more">+ {fuStats.count - fuStats.rows.length} more in your queue</div>
                )}
              </>
            )
          )}
        </div>

        {cfg.companies && (
          <VisitDayCard clientId={currentClientId} followUp={cfg.followUp} refreshKey={refreshKey} onViewContact={onViewContact} />
        )}

        {cfg.connections && (
          <OutreachCards clientId={currentClientId} userId={userId} outreach={cfg.outreach} refreshKey={refreshKey} onViewContact={onViewContact} />
        )}

        {cfg.companies && (
          <Suspense fallback={<div className="dash-card outreach-muted">Loading map…</div>}>
            <CompanyMap clientId={currentClientId} statuses={cfg.statuses} followUp={cfg.followUp} refreshKey={refreshKey} onViewContact={onViewContact} />
          </Suspense>
        )}

      </div>

      {/* Right column on wide screens; below everything on narrow ones. */}
      {cfg.events && (
        <div className="dash-stack">
          <WhereToBeCard clientId={currentClientId} userId={userId} refreshKey={refreshKey} />
        </div>
      )}
      </div>
    </div>
  );
}
