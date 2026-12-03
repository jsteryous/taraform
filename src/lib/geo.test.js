import { describe, it, expect } from 'vitest';
import { groupByLocation, boundsOf, mapsSearchUrl, directionsUrl, formatMiles, lastNoteLabel } from './geo';

describe('groupByLocation', () => {
  it('sorts companies by where their address stands', () => {
    const g = groupByLocation([
      { id: 1, address: '1 Main St', geoStatus: 'found', geoLat: 34.8, geoLng: -82.4 },
      { id: 2, address: '2 Main St', geoStatus: 'pending', geoLat: null, geoLng: null },
      { id: 3, address: 'PO Box 9', geoStatus: 'not_found', geoLat: null, geoLng: null },
      { id: 4, address: null, geoStatus: null },
      { id: 5, address: '' },
    ]);
    expect(g.placed.map(c => c.id)).toEqual([1]);
    expect(g.pending.map(c => c.id)).toEqual([2]);
    expect(g.notFound.map(c => c.id)).toEqual([3]);
    expect(g.missing.map(c => c.id)).toEqual([4, 5]);
  });

  it('never pins a company whose status says found but has no coordinates', () => {
    const g = groupByLocation([{ id: 1, address: '1 Main St', geoStatus: 'found', geoLat: null, geoLng: null }]);
    expect(g.placed).toEqual([]);
    expect(g.pending.map(c => c.id)).toEqual([1]);
  });

  it('treats an address with no status yet as pending (saved before a reload)', () => {
    expect(groupByLocation([{ id: 1, address: '1 Main St' }]).pending).toHaveLength(1);
  });
});

describe('boundsOf', () => {
  it('is null with no pins', () => {
    expect(boundsOf([])).toBeNull();
  });
  it('spans every pin', () => {
    expect(boundsOf([{ geoLat: 34.8, geoLng: -82.4 }, { geoLat: 34.9, geoLng: -82.3 }]))
      .toEqual([[34.8, -82.4], [34.9, -82.3]]);
  });
});

describe('mapsSearchUrl', () => {
  it('encodes the address into a keyless Google Maps search', () => {
    expect(mapsSearchUrl('307 Main St, Greenville, SC 29609'))
      .toBe('https://www.google.com/maps/search/?api=1&query=307%20Main%20St%2C%20Greenville%2C%20SC%2029609');
  });
});

describe('directionsUrl', () => {
  it('drives to the address, leaving the origin to the phone', () => {
    const u = new URL(directionsUrl({ address: '307 Main St, Greenville, SC', geoLat: 34.8, geoLng: -82.4 }));
    expect(u.pathname).toBe('/maps/dir/');
    expect(u.searchParams.get('destination')).toBe('307 Main St, Greenville, SC');
    expect(u.searchParams.get('travelmode')).toBe('driving');
    expect(u.searchParams.has('origin')).toBe(false);
  });
  it('falls back to coordinates with no address', () => {
    expect(new URL(directionsUrl({ geoLat: 34.8, geoLng: -82.4 })).searchParams.get('destination')).toBe('34.8,-82.4');
  });
});

describe('formatMiles', () => {
  it('shows tenths up close and whole miles far away', () => {
    expect(formatMiles(0.04)).toBe('under 0.1 mi');
    expect(formatMiles(2.345)).toBe('2.3 mi');
    expect(formatMiles(14.6)).toBe('15 mi');
    expect(formatMiles(NaN)).toBe('');
  });
});

describe('lastNoteLabel', () => {
  const now = new Date(2026, 11, 3, 15, 0);
  it('counts calendar days, not 24-hour spans', () => {
    expect(lastNoteLabel(new Date(2026, 11, 3, 8, 0).toISOString(), now)).toBe('Last note today');
    expect(lastNoteLabel(new Date(2026, 11, 2, 23, 0).toISOString(), now)).toBe('Last note yesterday');
    expect(lastNoteLabel(new Date(2026, 10, 21, 9, 0).toISOString(), now)).toBe('Last note 12 days ago');
  });
  it('says so when there are no notes', () => {
    expect(lastNoteLabel(null, now)).toBe('No notes yet');
  });
  it('switches to a month past 60 days', () => {
    expect(lastNoteLabel(new Date(2026, 1, 10).toISOString(), now)).toMatch(/^Last note \w+ 2026$/);
  });
});
