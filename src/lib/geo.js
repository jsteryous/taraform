// Pure helpers for the company map (PLAN.md "Call days"). No React, no Supabase.
//
// Coordinates come from the server (db/20261120_company_address_geo.sql); this file only
// sorts companies by where their address stands and builds plain Google Maps links, which
// need no API key and store nothing.

// A Google Maps search for one address. Opens the Maps app on a phone.
export function mapsSearchUrl(address) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address || '')}`;
}

// Driving directions to one company, from wherever the phone is (Google Maps fills in the
// origin). The address reads better in Maps than bare coordinates; coordinates are the
// fallback for a pin whose address text has gone missing.
export function directionsUrl(c) {
  const destination = c?.address || `${c?.geoLat},${c?.geoLng}`;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', travelmode: 'driving', destination })}`;
}

// Straight-line miles for the pin card. Tenths up close, whole miles past 10.
export function formatMiles(mi) {
  if (!Number.isFinite(mi)) return '';
  if (mi < 0.1) return 'under 0.1 mi';
  return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}

// "Last note today" / "… 12 days ago" / "No notes yet", by calendar day in local time.
export function lastNoteLabel(iso, now = new Date()) {
  if (!iso) return 'No notes yet';
  const day = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const n = Math.round((day(now) - day(iso)) / 86400000);
  if (n <= 0) return 'Last note today';
  if (n === 1) return 'Last note yesterday';
  if (n < 60) return `Last note ${n} days ago`;
  return `Last note ${new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`;
}

// Where each company's address stands, for the map and its cleanup list.
//   placed:   has coordinates — a pin
//   pending:  address saved, the server hasn't looked it up yet
//   notFound: the geocoder couldn't match it — usually a typo, a PO box or a missing ZIP
//   missing:  no address at all
export function groupByLocation(companies) {
  const out = { placed: [], pending: [], notFound: [], missing: [] };
  for (const c of companies || []) {
    if (!c.address) out.missing.push(c);
    else if (c.geoStatus === 'found' && Number.isFinite(c.geoLat) && Number.isFinite(c.geoLng)) out.placed.push(c);
    else if (c.geoStatus === 'not_found') out.notFound.push(c);
    else out.pending.push(c);
  }
  return out;
}

// Map bounds [[south, west], [north, east]] around the pins, or null with none.
export function boundsOf(points) {
  if (!points?.length) return null;
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const p of points) {
    s = Math.min(s, p.geoLat); n = Math.max(n, p.geoLat);
    w = Math.min(w, p.geoLng); e = Math.max(e, p.geoLng);
  }
  return [[s, w], [n, e]];
}
