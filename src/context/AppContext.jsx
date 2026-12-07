import { createContext, useContext, useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  fetchContactsPage, fetchFullContact, contactStillMatches,
  insertContact, upsertContact, deleteContactById, isNewerVersion,
} from '../lib/contacts';
import { hasActiveFilters } from '../lib/contactFilters';
import { classifyError } from '../lib/errors';

// State + orchestration only. Every query lives in src/lib/contacts.js (contacts) or
// src/lib/api.js (clients, members, offers) — don't build supabase queries in here.

// Two contexts so UI-only state changes (toast, theme) don't re-render data consumers
// and data changes don't re-render UI-only consumers (Toast).
const AppDataContext = createContext(null);
const AppUIContext   = createContext(null);

// followUp: null, or the resolved { days, statuses } config while the queue filter is
// active — carried in the filter itself so applyContactFilters stays config-free.
// companies: false hides kind = 'company' rows (the default — the list is mostly people),
// true shows both kinds, 'only' shows companies alone. Search ignores it, so typing a company's name still finds it.
export const EMPTY_FILTERS = { search: '', statuses: null, counties: [], phone: '', activity: '', email: '', followUp: null, companies: false, familiarity: [] };

export function AppProvider({ children }) {
  const [user, setUser]                       = useState(null);
  const [clientsList, setClientsList]         = useState([]);
  // False until the first workspace fetch returns, so "you are in no workspace" can be
  // told apart from "we have not asked yet".
  const [clientsLoaded, setClientsLoaded]     = useState(false);
  const [currentClientId, setCurrentClientId] = useState(null);
  const [currentContact, setCurrentContact]   = useState(null);
  const [theme, setThemeState]                = useState(() => localStorage.getItem('taraform_theme') || 'dark');
  const [toast, setToast]                     = useState(null);

  // Paginated contact state
  const [contacts, setContacts]               = useState([]);
  const [totalCount, setTotalCount]           = useState(0);
  const [loadingContacts, setLoadingContacts] = useState(false);

  // Filter state — single object so it survives contact navigation without prop drilling
  const [filters, setFilters] = useState(EMPTY_FILTERS);

  // loadingRef: synchronous guard for loadMoreContacts (state updates are async,
  // so a ref is the only reliable way to prevent concurrent fetches).
  const loadingRef  = useRef(false);
  const contactsRef = useRef([]);
  // Live filter snapshot for post-save drift checks, which run outside the render that
  // owns `filters` and must not force saveContact to change identity on every keystroke.
  const filtersRef  = useRef(filters);
  filtersRef.current = filters;

  // id -> the updated_at the server last confirmed for that contact. This is the version
  // saveContact writes against (see upsertContact), and it lives here rather than on the
  // contact object because useDraftSave stamps an optimistic local updatedAt on the draft.
  const versionsRef = useRef(new Map());
  // Per-contact save queue. Blur-to-save fires several writes in quick succession and each
  // one's precondition is the version the previous produced, so overlapping them would
  // make a user conflict with themselves.
  const saveQueueRef = useRef(new Map());

  // Only ever ADVANCES a version, never rolls one back. A list read that started before
  // one of our own writes landed comes back carrying the pre-write updated_at; storing it
  // would leave every later save on that contact asserting a version the row no longer
  // has, and each would fail as a phantom "changed somewhere else" conflict until the
  // contact was reopened. The focus-refresh below makes that race routine rather than
  // theoretical — calling a lead means leaving the tab and coming back, which fires a list
  // load at the same moment the call note is logged. A full page reload drops the ref
  // entirely, which is the escape hatch if a version ever does get stuck ahead of the row.
  const rememberVersions = useCallback((list) => {
    for (const c of list) {
      if (c?.id == null || !c.updatedAt) continue;
      if (!isNewerVersion(c.updatedAt, versionsRef.current.get(c.id))) continue;
      versionsRef.current.set(c.id, c.updatedAt);
    }
  }, []);

  // Stable setter — callbacks depend on it with stable dep arrays.
  const setLoading = useCallback((val) => {
    loadingRef.current = val;
    setLoadingContacts(val);
  }, []);

  const _setContacts = useCallback((updater) => {
    setContacts(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      contactsRef.current = next;
      return next;
    });
  }, []);

  const currentClient = clientsList.find(c => c.id === currentClientId) || null;

  // Reset filters when the client changes
  useEffect(() => {
    setFilters(EMPTY_FILTERS);
  }, [currentClientId]);

  // `action` ({ label, onClick }) adds a button — "Saved Acme · Open". A toast with one
  // stays up longer, long enough to reach for. Each toast owns the timer, so an earlier
  // toast's timeout can't cut a later one short.
  const toastTimer = useRef(null);
  const hideToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast(null);
  }, []);
  const showToast = useCallback((msg, variant = 'default', { action } = {}) => {
    clearTimeout(toastTimer.current);
    setToast({ msg, variant, action, id: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), action ? 7000 : 2500);
  }, []);

  const setTheme = useCallback((name) => {
    setThemeState(name);
    localStorage.setItem('taraform_theme', name);
    document.body.classList.remove('theme-dim', 'theme-light');
    if (name === 'dim') document.body.classList.add('theme-dim');
    if (name === 'light') document.body.classList.add('theme-light');
  }, []);

  // ── Load first page with filters ──────────────────────────
  const loadContacts = useCallback(async (clientId, filters = {}) => {
    if (!clientId) return;
    setLoading(true);
    try {
      const { contacts: page, count } = await fetchContactsPage(clientId, filters);
      rememberVersions(page);
      _setContacts(page);
      setTotalCount(count);
    } catch (e) {
      console.error('loadContacts error:', e);
      showToast(classifyError(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [setLoading, _setContacts, showToast, rememberVersions]);

  // Refresh page 1 when the tab regains focus — picks up contacts added externally
  // (LandID extension, CSV imports in another tab, etc.) without a manual reload.
  // Must come after loadContacts is declared (TDZ if placed earlier).
  useEffect(() => {
    if (!currentClientId) return;
    let lastRefresh = Date.now();
    function refresh() {
      if (document.visibilityState !== 'visible') return;
      if (loadingRef.current) return;
      const now = Date.now();
      if (now - lastRefresh < 2000) return;
      lastRefresh = now;
      loadContacts(currentClientId, filters);
    }
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [currentClientId, filters, loadContacts]);

  // ── Load next page (append) ───────────────────────────────
  const loadMoreContacts = useCallback(async (clientId, filters = {}) => {
    if (!clientId || loadingRef.current) return;
    setLoading(true);
    try {
      const { contacts: page } = await fetchContactsPage(clientId, filters, contactsRef.current.length);
      rememberVersions(page);
      _setContacts(prev => [...prev, ...page]);
    } catch (e) {
      console.error('loadMoreContacts error:', e);
      showToast(classifyError(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [setLoading, _setContacts, showToast, rememberVersions]);

  // ── Load full contact (with JSONB) for detail view ────────
  const loadFullContact = useCallback(async (contactId) => {
    try {
      const full = await fetchFullContact(contactId);
      if (!full) {
        showToast('Record not found.', 'error');
        return null;
      }
      rememberVersions([full]);
      _setContacts(prev => prev.map(c => c.id === full.id ? full : c));
      setCurrentContact(prev => prev?.id === full.id ? full : prev);
      return full;
    } catch (e) {
      console.error('loadFullContact error:', e);
      showToast(classifyError(e), 'error');
      return null;
    }
  }, [_setContacts, showToast, rememberVersions]);

  // A row edited in the detail overlay can drift out of the active filter — status moved
  // to Dead/Pass, a note logged while the follow-up queue is showing, a number struck.
  // Ask the server, reusing the exact query the list was built from, and drop the row if
  // it no longer belongs. This replaced contactMatchesFilters, a second copy of every
  // filter predicate maintained by hand in JS.
  //
  // Deliberately NOT awaited by saveContact: the caller's "Saved" indicator shouldn't wait
  // on a cosmetic re-check, and if it fails the row simply stays put. totalCount is left
  // alone — like the old client-side filter, drift changes what's listed, not the server's
  // count for these filters.
  const dropIfDrifted = useCallback((id, clientId, filters) => {
    if (!hasActiveFilters(filters)) return; // nothing to drift out of
    contactStillMatches(id, clientId, filters)
      .then(stillMatches => {
        if (stillMatches) return;
        _setContacts(prev => prev.filter(c => c.id !== id));
      })
      .catch(e => console.error('drift re-check failed:', e));
  }, [_setContacts]);

  const writeContact = useCallback(async (contact) => {
    // Write against the version the server last confirmed. No entry means we never read
    // this row from the server, so there's no version to assert and the write is unguarded
    // — same as the old behaviour, rather than a spurious conflict.
    const expected = versionsRef.current.get(contact.id) ?? null;
    const updatedAt = await upsertContact(contact, user.id, currentClientId, expected);
    versionsRef.current.set(contact.id, updatedAt);

    const saved = { ...contact, updatedAt };
    _setContacts(prev => {
      const idx = prev.findIndex(c => c.id === saved.id);
      if (idx >= 0) { const next = [...prev]; next[idx] = saved; return next; }
      return [saved, ...prev];
    });
    setCurrentContact(prev => prev?.id === saved.id ? saved : prev);
    dropIfDrifted(saved.id, currentClientId, filtersRef.current);
    return saved;
  }, [user, currentClientId, _setContacts, dropIfDrifted]);

  const saveContact = useCallback(async (contact) => {
    if (!user || !currentClientId) return;

    if (contact.id == null) {
      const saved = await insertContact(contact, user.id, currentClientId);
      rememberVersions([saved]);
      _setContacts(prev => [saved, ...prev]);
      dropIfDrifted(saved.id, currentClientId, filtersRef.current);
      return saved;
    }

    // Queue behind any save already in flight for this contact, so each write asserts the
    // version its predecessor produced. `.catch(() => {})` on the link, not the result:
    // a failed save must not poison the queue, but the caller still sees its own error.
    const queue = saveQueueRef.current;
    const run = (queue.get(contact.id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => writeContact(contact));
    queue.set(contact.id, run);
    run.catch(() => {}).finally(() => {
      if (queue.get(contact.id) === run) queue.delete(contact.id);
    });
    return run;
  }, [user, currentClientId, _setContacts, dropIfDrifted, rememberVersions, writeContact]);

  // Resolves once every save queued so far has finished, failed or not. For a view that
  // refetches when the contact overlay closes (Dashboard): Back can be pressed while the
  // last save is still on the wire, and reading before it lands shows the old row.
  const settleSaves = useCallback(() =>
    Promise.all([...saveQueueRef.current.values()].map(p => p.catch(() => {}))), []);

  const deleteContact = useCallback(async (id) => {
    await deleteContactById(id);
    versionsRef.current.delete(id);
    _setContacts(prev => prev.filter(c => c.id !== id));
    setTotalCount(prev => prev - 1);
    setCurrentContact(prev => prev?.id === id ? null : prev);
  }, [_setContacts]);

  // Re-check one contact against the active filters without saving it — for a change made
  // through another table (a familiarity level) that can still move it out of the list.
  const recheckContact = useCallback((id) => {
    dropIfDrifted(id, currentClientId, filtersRef.current);
  }, [currentClientId, dropIfDrifted]);

  // ── Split context values ──────────────────────────────────
  // Data value: changes on contact/client/filter state — never on toast or theme.
  const dataValue = useMemo(() => ({
    user, setUser,
    clientsList, setClientsList,
    clientsLoaded, setClientsLoaded,
    currentClientId, setCurrentClientId,
    currentClient,
    contacts, setContacts: _setContacts,
    totalCount, setTotalCount,
    loadingContacts,
    currentContact, setCurrentContact,
    loadContacts, loadMoreContacts, loadFullContact, saveContact, deleteContact, recheckContact, settleSaves,
    filters, setFilters,
  }), [user, clientsList, clientsLoaded, currentClientId, currentClient, contacts, totalCount,
      loadingContacts, currentContact, filters,
      loadContacts, loadMoreContacts, loadFullContact, saveContact, deleteContact, recheckContact, settleSaves, _setContacts]);

  // UI value: only changes on toast or theme — never on contact data.
  const uiValue = useMemo(() => ({
    toast, showToast, hideToast, theme, setTheme,
  }), [toast, showToast, hideToast, theme, setTheme]);

  return (
    <AppDataContext.Provider value={dataValue}>
      <AppUIContext.Provider value={uiValue}>
        {children}
      </AppUIContext.Provider>
    </AppDataContext.Provider>
  );
}

export const useAppData = () => useContext(AppDataContext);
export const useAppUI   = () => useContext(AppUIContext);
// Combined hook for components that need both — backwards-compatible with all existing callsites.
export const useApp     = () => ({ ...useAppData(), ...useAppUI() });
