import { describe, expect, it } from 'vitest';
import {
  MAX_RANGE_DAYS,
  addLocalDays,
  chooseBucket,
  daysBetween,
  localDateOf,
  parseAnalyticsRange,
  rangeQuery,
} from '@/modules/analytics/range';

const NOW = new Date('2026-03-15T10:00:00.000Z');

describe('analytics range parsing', () => {
  it('defaults to the last 30 local days ending today', () => {
    const { range, error } = parseAnalyticsRange({}, NOW);
    expect(error).toBeNull();
    expect(range.preset).toBe('30d');
    expect(range.timezone).toBe('Africa/Lagos');
    expect(range.fromDate).toBe('2026-02-14');
    expect(range.toDate).toBe('2026-03-15');
    // Lagos is UTC+1, so local midnight is 23:00Z the day before.
    expect(range.start?.toISOString()).toBe('2026-02-13T23:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-03-15T23:00:00.000Z');
  });

  it('converts a custom local range to half-open UTC instants', () => {
    const { range, error } = parseAnalyticsRange(
      { from: '2026-03-01', to: '2026-03-03', timezone: 'Africa/Lagos' },
      NOW,
    );
    expect(error).toBeNull();
    expect(range.preset).toBe('custom');
    expect(range.start?.toISOString()).toBe('2026-02-28T23:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-03-03T23:00:00.000Z');
  });

  it('respects a different timezone for the same dates', () => {
    const lagos = parseAnalyticsRange({
      from: '2026-03-01',
      to: '2026-03-01',
      timezone: 'Africa/Lagos',
    });
    const london = parseAnalyticsRange({
      from: '2026-03-01',
      to: '2026-03-01',
      timezone: 'Europe/London',
    });
    expect(lagos.range.start?.toISOString()).toBe('2026-02-28T23:00:00.000Z');
    expect(london.range.start?.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });

  it('reports a one-sided custom range and falls back to the default', () => {
    const { range, error } = parseAnalyticsRange({ from: '2026-03-01' }, NOW);
    expect(error).toMatch(/both a start and an end date/);
    expect(range.preset).toBe('30d');
    expect(range.fromDate).toBe('2026-02-14');
  });

  it('rejects a start date after the end date', () => {
    const { range, error } = parseAnalyticsRange({ from: '2026-03-10', to: '2026-03-01' }, NOW);
    expect(error).toMatch(/start date is after the end date/);
    expect(range.preset).toBe('30d');
  });

  it('rejects a calendar date that does not exist', () => {
    const { error } = parseAnalyticsRange({ from: '2026-02-30', to: '2026-03-01' }, NOW);
    expect(error).toMatch(/real calendar dates/);
  });

  it('clamps a span longer than the maximum and says so', () => {
    const { range, error } = parseAnalyticsRange({ from: '2020-01-01', to: '2026-01-01' }, NOW);
    expect(error).toContain(String(MAX_RANGE_DAYS));
    expect(range.preset).toBe('custom');
    expect(range.toDate).toBe('2021-12-31');
  });

  it('supports all time with no lower bound', () => {
    const { range, error } = parseAnalyticsRange({ preset: 'all' }, NOW);
    expect(error).toBeNull();
    expect(range.start).toBeNull();
    expect(range.fromDate).toBeNull();
  });

  it('falls back to Lagos for an unknown timezone and explains it', () => {
    const { range, error } = parseAnalyticsRange({ timezone: 'Mars/Olympus' }, NOW);
    expect(error).toMatch(/Unknown timezone/);
    expect(range.timezone).toBe('Africa/Lagos');
  });

  it('falls back to the default preset for an unknown value', () => {
    const { range, error } = parseAnalyticsRange({ preset: 'last-decade' }, NOW);
    expect(error).toMatch(/Unknown range/);
    expect(range.preset).toBe('30d');
  });
});

describe('local date helpers', () => {
  it('reads the local calendar date of an instant', () => {
    expect(localDateOf(new Date('2026-02-28T23:30:00.000Z'), 'Africa/Lagos')).toBe('2026-03-01');
    expect(localDateOf(new Date('2026-02-28T22:30:00.000Z'), 'Africa/Lagos')).toBe('2026-02-28');
  });

  it('shifts dates across month and year boundaries', () => {
    expect(addLocalDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addLocalDays('2024-02-28', 1)).toBe('2024-02-29');
  });

  it('counts days inclusively', () => {
    expect(daysBetween('2026-03-01', '2026-03-01')).toBe(1);
    expect(daysBetween('2026-03-01', '2026-03-31')).toBe(31);
  });
});

describe('range bucket', () => {
  it('chooses a bucket from the span', () => {
    expect(chooseBucket(parseAnalyticsRange({ preset: '30d' }, NOW).range)).toBe('day');
    expect(chooseBucket(parseAnalyticsRange({ preset: '90d' }, NOW).range)).toBe('week');
    expect(chooseBucket(parseAnalyticsRange({ preset: 'all' }, NOW).range)).toBe('month');
    expect(
      chooseBucket(parseAnalyticsRange({ from: '2024-01-01', to: '2025-06-01' }, NOW).range),
    ).toBe('month');
  });
});

describe('range query', () => {
  it('round-trips a custom range through the query string', () => {
    const { range } = parseAnalyticsRange({ from: '2026-03-01', to: '2026-03-03' }, NOW);
    expect(rangeQuery(range)).toEqual({
      preset: 'custom',
      timezone: 'Africa/Lagos',
      from: '2026-03-01',
      to: '2026-03-03',
    });
  });

  it('omits dates for a preset range', () => {
    const { range } = parseAnalyticsRange({ preset: '7d' }, NOW);
    expect(rangeQuery(range)).toEqual({ preset: '7d', timezone: 'Africa/Lagos' });
  });
});
