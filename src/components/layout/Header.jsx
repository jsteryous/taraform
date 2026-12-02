import { useState, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { getClients } from '../../lib/api';
import ManageClientsModal from '../modals/ManageClientsModal';
import PhoneSyncModal from '../modals/PhoneSyncModal';
import YourGroupsModal from '../modals/YourGroupsModal';
import { resolveConfig } from '../../lib/clientConfig';
import {
  Settings, LayoutDashboard, ChevronDown, Moon, SunMoon, Sun, Plus, LogOut, Smartphone, Users,
} from 'lucide-react';

function hasActiveFilters(f) {
  if (!f) return false;
  return !!(f.search || (f.statuses !== null) || (f.counties?.length) || f.phone || f.email || f.activity);
}

export default function Header({ onAddContact, onImport, onExport, onDashboard, dashboardActive }) {
  const { user, clientsList, setClientsList, setClientsLoaded, currentClientId, setCurrentClientId, currentClient, theme, setTheme, loadContacts, showToast, filters, totalCount } = useApp();
  const filtered = hasActiveFilters(filters);
  const [clientDropOpen, setClientDropOpen] = useState(false);
  const [themeOpen, setThemeOpen]         = useState(false);
  const [showClients, setShowClients]     = useState(false);
  const [showPhoneSync, setShowPhoneSync] = useState(false);
  const [showGroups, setShowGroups]       = useState(false);
  const connections = !!currentClient && resolveConfig(currentClient).connections;
  const themeRef = useRef(null);
  const clientDropRef = useRef(null);

  // With one workspace there is no picker (see below), so it has to be selected for the
  // person. That includes the case where the workspace they were in was just deleted and
  // one remains: without the id check they would be left pointing at a workspace that no
  // longer exists, with no control on screen to leave it.
  function selectIfOnlyOne(clients) {
    if (clients.length !== 1 || clients[0].id === currentClientId) return;
    setCurrentClientId(clients[0].id);
    loadContacts(clients[0].id);
  }

  useEffect(() => {
    getClients().then(clients => {
      setClientsList(clients);
      setClientsLoaded(true);
      selectIfOnlyOne(clients);
    }).catch(() => showToast('Failed to load clients — check your connection'));
  }, []); // eslint-disable-line

  useEffect(() => {
    function handler(e) {
      if (themeRef.current && !themeRef.current.contains(e.target)) setThemeOpen(false);
      if (clientDropRef.current && !clientDropRef.current.contains(e.target)) setClientDropOpen(false);
    }
    function onKey(e) {
      if (e.key === 'Escape') { setThemeOpen(false); setClientDropOpen(false); }
    }
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  async function handleClientSwitch(id) {
    setCurrentClientId(id);
    if (id) loadContacts(id);
    // settings are re-fetched by the useEffect on currentClientId
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    window.location.reload();
  }

  const ThemeIcon = { dark: Moon, dim: SunMoon, light: Sun }[theme] || Moon;

  return (
    <>
      <header>
        <div className="header-top">
          <div className="header-left">
            <h1>Taraform</h1>
            <div className="client-switcher">
              {/* Someone in exactly one workspace has nothing to pick, so they get its name and
                  no menu. Hiding the picker is presentation only: which workspaces a person
                  can see is decided by their membership rows and RLS, never by this. */}
              {clientsList.length === 1 ? (
                <span className="client-name-static">{clientsList[0].name}</span>
              ) : (
              <div ref={clientDropRef} style={{ position: 'relative' }}>
                <button className="client-drop-btn" onClick={() => setClientDropOpen(o => !o)}>
                  <span className="client-drop-name">{clientsList.find(c => c.id === currentClientId)?.name || '— Select Client —'}</span>
                  <ChevronDown size={12} style={{ opacity: 0.5, flexShrink: 0 }} />
                </button>
                {clientDropOpen && (
                  <div className="client-drop-menu">
                    <div className="client-drop-label">— Select Client —</div>
                    {clientsList.map(c => (
                      <div key={c.id}
                        className={`client-drop-item${c.id === currentClientId ? ' active' : ''}`}
                        onClick={() => { handleClientSwitch(c.id); setClientDropOpen(false); }}
                      >
                        {c.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}
              {/* Settings and members are the owner's to change (enforced by RLS), so only
                  an owner is offered the way in. */}
              {clientsList.some(c => c.role === 'owner') && (
                <button className="client-switcher-gear" onClick={() => setShowClients(true)} title="Workspace settings"><Settings size={14} /></button>
              )}
            </div>
          </div>
          <div className="user-info">
            <span>{user?.email}</span>
            {connections && (
              <button className="logout-btn" onClick={() => setShowGroups(true)} title="Your groups: clubs, schools and boards you're in">
                <Users size={14} />
              </button>
            )}
            <button className="logout-btn" onClick={() => setShowPhoneSync(true)} title="Caller ID on your phone">
              <Smartphone size={14} />
            </button>
            <div ref={themeRef} style={{ position: 'relative' }}>
              <button className="theme-toggle-btn" onClick={() => setThemeOpen(o => !o)}>
                <ThemeIcon size={14} />
                <span className="theme-toggle-label">{theme}</span>
              </button>
              {themeOpen && (
                <div className="theme-panel" style={{ display: 'block' }}>
                  {['dark', 'dim', 'light'].map(t => (
                    <button key={t} className={`theme-option${theme === t ? ' active' : ''}`} onClick={() => { setTheme(t); setThemeOpen(false); }}>
                      <span className={`swatch swatch-${t}`} /> {t.charAt(0).toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button className="logout-btn" onClick={handleLogout} title="Sign out"><LogOut size={14} /></button>
          </div>
        </div>

        <div className="header-bottom">
          <div className="header-actions">
            <button className="btn-primary" onClick={onAddContact} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}><Plus size={14} /> Add Contact</button>
            <button onClick={onImport}>Import CSV</button>
            <button onClick={onExport} title={filtered ? 'Exports all contacts matching your current filters' : 'Exports all contacts for this client'}>
              {currentClientId && totalCount > 0
                ? (filtered ? `Export Filtered (${totalCount})` : `Export All (${totalCount})`)
                : 'Export All'}
            </button>
            <button onClick={onDashboard}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', ...(dashboardActive ? { background: 'color-mix(in srgb, var(--accent) 15%, transparent)', borderColor: 'color-mix(in srgb, var(--accent) 50%, transparent)', color: 'var(--accent)' } : {}) }}>
              <LayoutDashboard size={14} /> Dashboard
            </button>
          </div>
          <div id="statsBar" className="stats-bar" />
        </div>
      </header>

      <ManageClientsModal
        open={showClients}
        onClose={() => setShowClients(false)}
        onClientsChange={clients => {
          setClientsList(clients);
          selectIfOnlyOne(clients);
        }}
      />

      <PhoneSyncModal open={showPhoneSync} onClose={() => setShowPhoneSync(false)} />
      {connections && <YourGroupsModal open={showGroups} onClose={() => setShowGroups(false)} />}
    </>
  );
}