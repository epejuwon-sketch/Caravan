import { describe, expect, it } from 'vitest';
import { isValidTimezoneName, utcToWallClock, wallClockToUtc } from '@/lib/datetime';

describe('deadline wall-clock conversion', () => {
  it('treats an unzoned value as UTC', () => {
    expect(wallClockToUtc('2030-03-31T17:00')?.toISOString()).toBe('2030-03-31T17:00:00.000Z');
  });

  it('applies a fixed-offset African timezone', () => {
    expect(wallClockToUtc('2030-03-31T17:00', 'Africa/Lagos')?.toISOString()).toBe(
      '2030-03-31T16:00:00.000Z',
    );
  });

  it('applies a daylight-saving timezone in both seasons', () => {
    expect(wallClockToUtc('2030-01-15T12:00', 'Europe/London')?.toISOString()).toBe(
      '2030-01-15T12:00:00.000Z',
    );
    expect(wallClockToUtc('2030-07-15T12:00', 'Europe/London')?.toISOString()).toBe(
      '2030-07-15T11:00:00.000Z',
    );
  });

  it('accepts a date without a time', () => {
    expect(wallClockToUtc('2030-03-31', 'Africa/Lagos')?.toISOString()).toBe(
      '2030-03-30T23:00:00.000Z',
    );
  });

  it('returns null for malformed input rather than guessing', () => {
    expect(wallClockToUtc('31/03/2030')).toBeNull();
    expect(wallClockToUtc('')).toBeNull();
    expect(wallClockToUtc('tomorrow')).toBeNull();
  });

  it('falls back to UTC for unknown timezones instead of using the server zone', () => {
    expect(wallClockToUtc('2030-03-31T17:00', 'Lagos')?.toISOString()).toBe(
      '2030-03-31T17:00:00.000Z',
    );
    expect(isValidTimezoneName('Lagos')).toBe(false);
    expect(isValidTimezoneName('Africa/Lagos')).toBe(true);
  });

  it('round-trips through the editing format', () => {
    const instant = wallClockToUtc('2030-03-31T17:00', 'Africa/Lagos');
    expect(instant).not.toBeNull();
    expect(utcToWallClock(instant, 'Africa/Lagos')).toBe('2030-03-31T17:00');
    expect(utcToWallClock(instant, 'UTC')).toBe('2030-03-31T16:00');
  });

  it('renders an empty value for missing dates', () => {
    expect(utcToWallClock(null)).toBe('');
    expect(utcToWallClock(undefined, 'Africa/Lagos')).toBe('');
  });
});
