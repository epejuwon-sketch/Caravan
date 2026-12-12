/**
 * Wall-clock conversions for provider deadlines.
 *
 * A deadline such as "31 March 2026, 17:00" only means something with a timezone.
 * Forms collect the wall-clock time the provider states, and these helpers turn
 * it into the UTC instant stored in the database, and back again for editing.
 */

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

function zoneOffsetMs(instant: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const parts = formatter.formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour') % 24,
    read('minute'),
    read('second'),
  );

  return asUtc - instant.getTime();
}

export function isValidTimezoneName(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Interprets a `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` value as local time in the
 * given zone and returns the matching UTC instant. Unknown zones fall back to
 * UTC so the value is never silently shifted by the server's own timezone.
 */
export function wallClockToUtc(value: string, timeZone?: string | null): Date | null {
  const match = WALL_CLOCK.exec(value.trim());
  if (!match) return null;

  const [, year, month, day, hour = '00', minute = '00'] = match;
  const naive = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );

  if (!timeZone || !isValidTimezoneName(timeZone)) {
    return new Date(naive);
  }

  // Two passes settle the offset correctly across daylight-saving boundaries.
  const firstPass = new Date(naive - zoneOffsetMs(new Date(naive), timeZone));
  const secondPass = new Date(naive - zoneOffsetMs(firstPass, timeZone));
  return secondPass;
}

/** Formats a UTC instant as the wall-clock value for an `<input type="datetime-local">`. */
export function utcToWallClock(instant: Date | null | undefined, timeZone?: string | null): string {
  if (!instant) return '';

  if (!timeZone || !isValidTimezoneName(timeZone)) {
    return instant.toISOString().slice(0, 16);
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const parts = formatter.formatToParts(instant);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  const hour = read('hour') === '24' ? '00' : read('hour');
  return `${read('year')}-${read('month')}-${read('day')}T${hour}:${read('minute')}`;
}

/**
 * Formats a deadline in the timezone the provider states, so a public page never
 * implies a different closing moment than the official notice. Falls back to UTC
 * when the record has no zone or the zone is not a valid IANA name.
 */
export function formatDeadlineWithZone(
  instant: Date | null | undefined,
  timeZone?: string | null,
): { date: string; zone: string } | null {
  if (!instant) return null;

  const zone = timeZone && isValidTimezoneName(timeZone) ? timeZone : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  });

  return { date: formatter.format(instant), zone };
}

/** Short UTC timestamp for message and activity metadata. */
export function formatTimestamp(value: Date | string | null | undefined): string {
  if (!value) return 'Unknown time';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';

  return `${new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date)} UTC`;
}
