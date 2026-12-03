import { describe, it, expect, vi } from 'vitest';
vi.mock('./supabase', () => ({ supabase: {} }));
import { groupEventsByDay } from './events';

const at = (y, m, d, h) => new Date(y, m, d, h).toISOString();

describe('groupEventsByDay', () => {
  const now = new Date(2026, 11, 3, 10); // Thu Dec 3, 10am local

  it('labels today and tomorrow, and groups same-day events together', () => {
    const days = groupEventsByDay([
      { id: 1, starts_at: at(2026, 11, 3, 17) },
      { id: 2, starts_at: at(2026, 11, 4, 7) },
      { id: 3, starts_at: at(2026, 11, 4, 18) },
      { id: 4, starts_at: at(2026, 11, 8, 12) },
    ], now);
    expect(days.map(d => d.label.slice(0, 8))).toEqual(['Today', 'Tomorrow', expect.any(String)]);
    expect(days.map(d => d.events.map(e => e.id))).toEqual([[1], [2, 3], [4]]);
    expect(days[2].label).not.toMatch(/Today|Tomorrow/);
  });

  it('handles month rollover for tomorrow', () => {
    const days = groupEventsByDay([{ id: 1, starts_at: at(2027, 0, 1, 9) }], new Date(2026, 11, 31, 20));
    expect(days[0].label).toBe('Tomorrow');
  });

  it('returns nothing for no events', () => {
    expect(groupEventsByDay([], now)).toEqual([]);
  });
});
