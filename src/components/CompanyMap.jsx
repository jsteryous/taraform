import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Map as MapIcon, MapPin } from 'lucide-react';
import { fetchCompanyLocations } from '../lib/contacts';
import { groupByLocation, boundsOf } from '../lib/geo';
import { displayName } from '../lib/links';
import CompanyPinCard, { useMyLocation } from './CompanyPinCard';

// Vite bundles the library, so the worker isn't next to it where MapLibre looks by default.
maplibregl.setWorkerUrl(workerUrl);

const SHOWN = 8;
// Where the map opens before any company has a pin.
const DEFAULT_CENTER = [-82.39, 34.85]; // [lng, lat]
const DEFAULT_ZOOM = 11;

// Dashboard card for workspaces with companies: every company with an address as a pin,
// colored by status, and the companies that aren't on the map yet, so missing addresses
// are a visible to-do instead of silently absent pins. Step 1 of PLAN.md "Call days".
//
// The map is MapLibre over OpenFreeMap vector tiles (OpenStreetMap data): free, no key. Coordinates come from the
// server (lib/geo.js explains the states); this only reads and draws.
export default function CompanyMap({ clientId, statuses, followUp, refreshKey = 0, onViewContact }) {
  const [groups, setGroups]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!clientId) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setGroups(groupByLocation(await fetchCompanyLocations(clientId)));
    } catch (e) {
      console.error('company map load error:', e);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => { load(); }, [load]);

  // Dashboard bumps refreshKey when the contact overlay closes; reload without the
  // Loading flash (which would also unmount the map and lose the camera).
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (refreshKey) loadRef.current({ quiet: true });
  }, [refreshKey]);

  // Stable across renders, so the pins (and the map's fit) are redrawn only on new data.
  const colorOf = useCallback(status => statuses?.find(s => s.value === status)?.color || '#9ca3af', [statuses]);
  const placed = groups?.placed || [];
  const here = useMyLocation();
  const [selectedId, setSelectedId] = useState(null);
  const selected = placed.find(c => c.id === selectedId) || null;
  const closeCard = useCallback(() => setSelectedId(null), []);
  // A pin that left the map (deleted, address cleared) on a refresh takes its card with it.
  useEffect(() => { if (selectedId != null && groups && !selected) setSelectedId(null); }, [groups, selected, selectedId]);
  // Switching workspace starts with no card.
  useEffect(() => { setSelectedId(null); }, [clientId]);
  const todo = groups ? [...groups.notFound, ...groups.pending, ...groups.missing] : [];

  return (
    <div className="dash-card">
      <div className="dash-section-title"><MapIcon size={13} /> Map</div>
      {loading && <div className="outreach-muted">Loading…</div>}
      {error && <div className="outreach-error">Failed to load the map: {error}</div>}
      {!loading && groups && (
        <>
          <div className="outreach-blurb">
            {placed.length} {placed.length === 1 ? 'company' : 'companies'} on the map
            {todo.length > 0 && <> · {todo.length} not yet</>}
          </div>
          <PinMap points={placed} colorOf={colorOf} selectedId={selected?.id ?? null} onSelect={setSelectedId}>
            {selected && (
              <CompanyPinCard
                company={selected} clientId={clientId} followUp={followUp} color={colorOf(selected.status)}
                here={here} onClose={closeCard} onViewContact={onViewContact}
              />
            )}
          </PinMap>
          <Legend statuses={statuses} points={placed} />
          {todo.length > 0 && <NotOnMap groups={groups} onViewContact={onViewContact} />}
        </>
      )}
    </div>
  );
}

// MapLibre is imperative, so it lives in a ref: created once, pins redrawn when they change.
// Tapping a pin selects it and the parent's card (passed in as children) appears; tapping
// empty map clears it. The card floats over the map on a wide screen and in fullscreen (it
// has to be inside the map element to be seen there), and sits under the map on a phone,
// where floating it would cover the whole 340px map.
// Pins are a GeoJSON layer drawn by the map itself (not DOM markers), with the company name
// beside each pin once you zoom in. The basemap follows the app theme and is swapped in place
// when the theme changes; every style load re-adds the pin layers (setStyle drops them).
function PinMap({ points, colorOf, selectedId, onSelect, children }) {
  const el = useRef(null);
  const map = useRef(null);
  const data = useRef(EMPTY);
  const [mapEl, setMapEl] = useState(null);
  const [fullscreen, setFullscreen] = useState(false);
  const narrow = useMedia(NARROW);
  const floating = fullscreen || !narrow;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const theme = useBodyTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLES[themeRef.current],
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      cooperativeGestures: true,   // the page scrolls past the map; ctrl/two fingers to zoom
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: { compact: true },
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    // Fullscreen: the browser's own where it can, a viewport-filling fallback where it can't
    // (iPhone Safari). MapLibre lifts cooperativeGestures while fullscreen, so plain scroll/pinch zooms.
    const fs = new maplibregl.FullscreenControl({ container: el.current });
    fs.on('fullscreenstart', () => setFullscreen(true));
    fs.on('fullscreenend', () => setFullscreen(false));
    m.addControl(fs, 'top-right');
    // The compact attribution opens expanded on wide screens; start it folded to its (i).
    m.once('load', () => el.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'));

    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'company-map-popup' });
    m.on('style.load', () => {
      tuneBasemap(m, themeRef.current);
      addPinLayers(m, data.current, themeRef.current, selectedRef.current);
    });
    m.on('mouseenter', PIN_LAYER, e => {
      m.getCanvas().style.cursor = 'pointer';
      const f = e.features[0];
      popup.setLngLat(f.geometry.coordinates)
        .setHTML(`<strong>${escapeHtml(f.properties.name)}</strong>${f.properties.status ? `<span>${escapeHtml(f.properties.status)}</span>` : ''}`)
        .addTo(m);
    });
    m.on('mouseleave', PIN_LAYER, () => { m.getCanvas().style.cursor = ''; popup.remove(); });
    // One click handler for the whole map, so a tap beside a pin still counts (fingers are
    // wider than a 6px dot) and a tap on bare map closes the card.
    m.on('click', e => {
      if (!m.getLayer(PIN_LAYER)) return;
      const { x, y } = e.point;
      const hits = m.queryRenderedFeatures([[x - TAP_SLOP, y - TAP_SLOP], [x + TAP_SLOP, y + TAP_SLOP]], { layers: [PIN_LAYER] });
      popup.remove();
      selectRef.current?.(hits[0]?.properties.id ?? null);
    });

    map.current = m;
    setMapEl(el.current);
    return () => { m.remove(); map.current = null; };
  }, []);

  const fitted = useRef(false);

  useEffect(() => {
    const m = map.current;
    if (m?.getLayer(SELECTED_LAYER)) m.setFilter(SELECTED_LAYER, selectedFilter(selectedId));
  }, [selectedId]);

  // Under the map, the card can open below the fold: bring it up into view.
  const below = useRef(null);
  useEffect(() => {
    if (selectedId != null && !floating) below.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedId, floating]);

  // A floating card mustn't hide the pin it's about: if the pin sits under the card, pan
  // just far enough to clear its right edge (or top, if there's no room beside it).
  useEffect(() => {
    const m = map.current;
    if (!m || selectedId == null || !floating) return;
    const pin = points.find(p => p.id === selectedId);
    const card = el.current?.querySelector('.pin-card');
    if (!pin || !card) return;
    const pt = m.project([pin.geoLng, pin.geoLat]);
    const box = el.current.getBoundingClientRect();
    const r = card.getBoundingClientRect();
    const left = r.left - box.left, right = r.right - box.left, top = r.top - box.top;
    const PAD = 28;
    if (pt.x < left - PAD || pt.x > right + PAD || pt.y < top - PAD) return;
    const roomRight = box.width - right > PAD * 2;
    const dx = roomRight ? right + PAD * 2 - pt.x : 0;
    const dy = roomRight ? 0 : top - PAD * 2 - pt.y;
    m.panBy([-dx, -dy], { duration: 300 });
  }, [selectedId, floating]); // eslint-disable-line react-hooks/exhaustive-deps

  // Theme switch: new basemap, same camera; style.load puts the pins back.
  const firstTheme = useRef(true);
  useEffect(() => {
    if (firstTheme.current) { firstTheme.current = false; return; }
    map.current?.setStyle(STYLES[theme]);
  }, [theme]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    data.current = {
      type: 'FeatureCollection',
      features: points.map(c => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [c.geoLng, c.geoLat] },
        properties: { id: c.id, name: displayName(c), status: c.status || '', color: colorOf(c.status) },
      })),
    };
    m.getSource(PIN_SOURCE)?.setData(data.current);
    // Fit once per map. A quiet refresh (back from a contact) redraws the pins but must not
    // throw away where you'd panned and zoomed to.
    if (fitted.current) return;
    const b = boundsOf(points);
    if (b) {
      fitted.current = true;
      // [[s, w], [n, e]] -> maplibre's [[w, s], [e, n]]
      m.fitBounds([[b[0][1], b[0][0]], [b[1][1], b[1][0]]], { padding: 50, maxZoom: 14, duration: 0 });
    }
  }, [points, colorOf]);

  return (
    <div className="company-map-wrap">
      <div ref={el} className="company-map" role="region" aria-label="Map of companies" />
      {floating && mapEl && children && createPortal(children, mapEl)}
      {!floating && children && <div ref={below} className="pin-card-below">{children}</div>}
      {points.length === 0 && (
        <div className="company-map-empty">
          <MapPin size={16} />
          <span>Add an address on a company&rsquo;s page and it shows up here within about 10 minutes.</span>
        </div>
      )}
    </div>
  );
}

// OpenFreeMap: free vector tiles from OpenStreetMap data, no key, commercial use allowed.
const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark:  'https://tiles.openfreemap.org/styles/dark',
};
// Stock basemaps are drawn for a whole-world view, so street names are small and, in the dark
// style, gray on near-black. This map is for finding a street to drive down: labels go up a
// size everywhere, and the dark style gets brighter roads and labels. Matched by layer id, so
// a renamed layer upstream just keeps its stock look rather than breaking the map.
const LABEL_SCALE = 1.2;
const DARK_TWEAKS = {
  line: {
    highway_minor:           '#2c2c2c',
    highway_path:            '#262626',
    highway_major_casing:    'rgba(120,120,120,0.9)',
    highway_major_inner:     '#242424',
    highway_major_subtle:    '#454545',
    highway_motorway_casing: 'rgba(150,150,150,0.9)',
    highway_motorway_subtle: '#3a3a3a',
  },
  text: {
    highway_name_other:    '#b5b5b5',
    highway_name_motorway: '#c8c8c8',
    water_name:            '#9a9a9a',
    place_other:   '#cfcfcf', place_suburb: '#cfcfcf', place_village: '#cfcfcf',
    place_town:    '#dedede', place_city:   '#e6e6e6', place_city_large: '#e6e6e6',
  },
};

function tuneBasemap(m, theme) {
  for (const layer of m.getStyle().layers) {
    if (layer.type !== 'symbol') continue;
    const size = m.getLayoutProperty(layer.id, 'text-size');
    if (size != null) m.setLayoutProperty(layer.id, 'text-size', scaleSize(size, LABEL_SCALE));
  }
  if (theme !== 'dark') return;
  const has = id => m.getLayer(id);
  for (const [id, color] of Object.entries(DARK_TWEAKS.line)) if (has(id)) m.setPaintProperty(id, 'line-color', color);
  for (const [id, color] of Object.entries(DARK_TWEAKS.text)) {
    if (!has(id)) continue;
    m.setPaintProperty(id, 'text-color', color);
    m.setPaintProperty(id, 'text-halo-color', 'rgba(0,0,0,0.9)');
    m.setPaintProperty(id, 'text-halo-width', 1.25);
    m.setPaintProperty(id, 'text-halo-blur', 0);
  }
}

// A number, or a zoom interpolate/step whose output stops are numbers. MapLibre only allows a
// zoom curve at the top of the expression, so the stops are scaled rather than wrapped in '*'.
function scaleSize(size, k) {
  const r = n => Math.round(n * k * 10) / 10;
  if (typeof size === 'number') return r(size);
  if (Array.isArray(size) && size[0] === 'interpolate') {
    return [...size.slice(0, 3), ...size.slice(3).map((v, i) => (i % 2 === 1 && typeof v === 'number' ? r(v) : v))];
  }
  if (Array.isArray(size) && size[0] === 'step') {
    return [...size.slice(0, 2), ...size.slice(2).map((v, i) => (i % 2 === 0 && typeof v === 'number' ? r(v) : v))];
  }
  return size;
}

const PIN_SOURCE = 'companies';
const PIN_LAYER = 'company-pins';
const SELECTED_LAYER = 'company-pins-selected';
const TAP_SLOP = 10; // px around a tap that still hits a pin
const selectedFilter = id => ['==', ['get', 'id'], id ?? -1];
const EMPTY = { type: 'FeatureCollection', features: [] };

function addPinLayers(m, geojson, theme, selectedId) {
  if (m.getSource(PIN_SOURCE)) return;
  const dark = theme === 'dark';
  m.addSource(PIN_SOURCE, { type: 'geojson', data: geojson });
  // A soft halo under each pin so it reads against busy streets.
  m.addLayer({
    id: 'company-pins-halo', type: 'circle', source: PIN_SOURCE,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 9, 14, 15],
      'circle-color': ['get', 'color'],
      'circle-opacity': 0.25,
      'circle-blur': 0.4,
    },
  });
  // A ring around the pin whose card is open.
  m.addLayer({
    id: SELECTED_LAYER, type: 'circle', source: PIN_SOURCE, filter: selectedFilter(selectedId),
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 15],
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-width': 3,
      'circle-stroke-color': dark ? '#ffffff' : '#111827',
    },
  });
  m.addLayer({
    id: PIN_LAYER, type: 'circle', source: PIN_SOURCE,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 5.5, 14, 8.5],
      'circle-color': ['get', 'color'],
      'circle-stroke-width': 2,
      'circle-stroke-color': dark ? '#f2f2f2' : '#ffffff',
    },
  });
  m.addLayer({
    id: 'company-labels', type: 'symbol', source: PIN_SOURCE, minzoom: 12,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 14,
      'text-offset': [0.9, 0],
      'text-anchor': 'left',
      'text-max-width': 12,
      'text-optional': true,
    },
    paint: {
      'text-color': dark ? '#ffffff' : '#111827',
      'text-halo-color': dark ? 'rgba(0,0,0,0.95)' : 'rgba(255,255,255,0.95)',
      'text-halo-width': 1.75,
    },
  });
}

const NARROW = '(max-width: 640px)'; // same breakpoint as the map's phone height in index.css
function useMedia(query) {
  const [hit, setHit] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setHit(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return hit;
}

// 'light' or 'dark' (dim counts as dark), following the class App puts on <body>.
function useBodyTheme() {
  const read = () => (document.body.classList.contains('theme-light') ? 'light' : 'dark');
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setTheme(read()));
    obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return theme;
}

// Only the statuses that have a pin, so the key stays short.
function Legend({ statuses, points }) {
  const used = new Set(points.map(p => p.status));
  const shown = (statuses || []).filter(s => used.has(s.value));
  if (!shown.length) return null;
  return (
    <div className="company-map-legend">
      {shown.map(s => (
        <span key={s.value} className="company-map-key">
          <span className="company-map-dot" style={{ background: s.color }} />{s.value}
        </span>
      ))}
    </div>
  );
}

// The cleanup list: what to fix first (an address the geocoder couldn't match), then
// what's on its way, then the companies with no address at all.
function NotOnMap({ groups, onViewContact }) {
  const [all, setAll] = useState(false);
  const rows = [
    ...groups.notFound.map(c => ({ c, why: 'Address not found' })),
    ...groups.pending.map(c => ({ c, why: 'Being placed' })),
    ...groups.missing.map(c => ({ c, why: 'No address' })),
  ];
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <div className="company-map-todo">
      <div className="company-map-todo-title">Not on the map yet</div>
      {shown.map(({ c, why }) => (
        <div key={c.id} className="outreach-row-head company-map-todo-row">
          <button type="button" className="outreach-name" onClick={() => onViewContact?.({ id: c.id })}>{displayName(c)}</button>
          <span className={`outreach-status${why === 'Address not found' ? ' company-map-warn' : ''}`}>{why}</span>
        </div>
      ))}
      {rows.length > SHOWN && (
        <button type="button" className="outreach-more" onClick={() => setAll(a => !a)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
