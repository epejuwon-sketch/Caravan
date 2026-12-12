import { describe, expect, it } from 'vitest';
import {
  deadlineLabel,
  deadlineState,
  daysRemaining,
  remainingLabel,
  sortByDeadline,
} from '@/modules/workspace/deadlines';

const NOW = new Date('2026-04-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

describe('deadline states', () => {
  it('reports no deadline when the record states none', () => {
    expect(deadlineState(null, NOW)).toBe('none');
    expect(remainingLabel(null, NOW)).toBe('No closing date stated');
  });

  it('distinguishes open, due soon and past', () => {
    expect(deadlineState(new Date(NOW.getTime() + 30 * DAY), NOW)).toBe('open');
    expect(deadlineState(new Date(NOW.getTime() + 10 * DAY), NOW)).toBe('due_soon');
    expect(deadlineState(new Date(NOW.getTime() - DAY), NOW)).toBe('past');
    expect(deadlineState(NOW, NOW)).toBe('past');
  });

  it('describes the time left in whole units', () => {
    expect(remainingLabel(new Date(NOW.getTime() + 3 * DAY), NOW)).toBe('3 days left');
    expect(remainingLabel(new Date(NOW.getTime() + DAY), NOW)).toBe('1 day left');
    expect(remainingLabel(new Date(NOW.getTime() + 2 * 60 * 60 * 1000), NOW)).toBe('2 hours left');
    expect(remainingLabel(new Date(NOW.getTime() + 5 * 60 * 1000), NOW)).toBe('5 minutes left');
  });

  it('describes a passed deadline without inventing precision', () => {
    expect(remainingLabel(new Date(NOW.getTime() - 4 * DAY), NOW)).toBe('Closed 4 days ago');
    expect(remainingLabel(new Date(NOW.getTime() - 60 * 1000), NOW)).toBe('Closed earlier today');
  });

  it('never returns a negative day count', () => {
    expect(daysRemaining(new Date(NOW.getTime() - 5 * DAY), NOW)).toBe(0);
    expect(daysRemaining(null, NOW)).toBeNull();
    expect(daysRemaining(new Date(NOW.getTime() + 2.9 * DAY), NOW)).toBe(2);
  });

  it('renders the provider’s own wall clock and timezone', () => {
    const label = deadlineLabel(new Date('2026-06-30T22:59:00.000Z'), 'Africa/Lagos');
    expect(label).toContain('Africa/Lagos');
    expect(label).toContain('30');
  });
});

describe('deadline ordering', () => {
  it('puts active work first, soonest deadline first, and undated records last', () => {
    const sorted = sortByDeadline([
      { id: 'none', closesAt: null, status: 'preparing' },
      { id: 'later', closesAt: new Date(NOW.getTime() + 20 * DAY), status: 'draft' },
      { id: 'sooner', closesAt: new Date(NOW.getTime() + 2 * DAY), status: 'preparing' },
      { id: 'archived', closesAt: new Date(NOW.getTime() + DAY), status: 'archived' },
    ]);

    expect(sorted.map((row) => row.id)).toEqual(['sooner', 'later', 'none', 'archived']);
  });
});
