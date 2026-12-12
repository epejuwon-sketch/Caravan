/**
 * Date ranges for analytics.
 *
 * A range is a pair of local calendar dates in one IANA timezone, converted to
 * UTC instants for the database. "1 March" means 1 March where the user is, not
 * where the server is, and a range is always half-open (`>= start`, `< end`) so
 * a record at 23:59:59.999 local is included exactly once.
 */
import { isValidTimezoneName, wallClockToUtc } from '@/lib/datetime';

export const RANGE_PRESETS = ['7d', '30d', '90d', '12m', 'all', 'custom'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const DEFAULT_RANGE_PRESET: RangePreset = '30d';
export const DEFAULT_ANALYTICS_TIMEZONE = 'Africa/Lagos';

/** Longest span a single report may cover. Keeps a report (and its export) bounded. */
export const MAX_RANGE_DAYS = 731;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export type AnalyticsRange = {
  preset: RangePreset;
  timezone: string;
  /** Inclusive local start date (`YYYY-MM-DD`), or null for "all time". */
  fromDate: string | null;
  /** Inclusive local end date (`YYYY-MM-DD`). */
  toDate: string;
  /** UTC instant of local start of day, or null for "all time". */
  start: Date | null;
  /** UTC instant of the next local midnight after `toDate` (exclusive). */
  endExclusive: Date;
  label: string;
};

export type RangeInput = {
  preset?: string | null;
  from?: string | null;
  to?: string | null;
  timezone?: string | null;
};

export type RangeResult = {
  range: AnalyticsRange;
  /** Set when the request was adjusted; the page shows this instead of hiding it. */
  error: string | null;
};

function isRealDate(value: string): boolean {
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    utc.getUTCFullYear() === Number(year) &&
    utc.getUTCMonth() === Number(month) - 1 &&
    utc.getUTCDate() === Number(day)
  );
}

export function localDateOf(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

export function addLocalDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + days));
  return shifted.toISOString().slice(0, 10);
}

/** Days between two local dates, inclusive of both ends. */
export function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000) + 1;
}

export function startOfLocalDay(date: string, timeZone: string): Date {
  return wallClockToUtc(`${date}T00:00`, timeZone) ?? new Date(`${date}T00:00:00Z`);
}

function formatRangeDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parsed);
}

function presetStart(today: string, preset: RangePreset): string | null {
  switch (preset) {
    case '7d':
      return addLocalDays(today, -6);
    case '30d':
      return addLocalDays(today, -29);
    case '90d':
      return addLocalDays(today, -89);
    case '12m':
      return addLocalDays(today, -364);
    case 'all':
    case 'custom':
      return null;
  }
}

function buildRange(input: {
  preset: RangePreset;
  timezone: string;
  fromDate: string | null;
  toDate: string;
}): AnalyticsRange {
  const { preset, timezone, fromDate, toDate } = input;
  const start = fromDate ? startOfLocalDay(fromDate, timezone) : null;
  const endExclusive = startOfLocalDay(addLocalDays(toDate, 1), timezone);

  const period = fromDate
    ? `${formatRangeDate(fromDate)} – ${formatRangeDate(toDate)}`
    : `Up to ${formatRangeDate(toDate)}`;
  const label = preset === 'all' ? `All time (${period}, ${timezone})` : `${period}, ${timezone}`;

  return { preset, timezone, fromDate, toDate, start, endExclusive, label };
}

/**
 * Parses range parameters from a URL. Invalid input never silently widens a
 * report: the caller receives the fallback range plus the reason to display.
 */
export function parseAnalyticsRange(
  input: RangeInput = {},
  now: Date = new Date(),
  fallbackPreset: RangePreset = DEFAULT_RANGE_PRESET,
): RangeResult {
  const errors: string[] = [];

  const requestedZone = input.timezone?.trim() || '';
  const timezone =
    requestedZone && isValidTimezoneName(requestedZone)
      ? requestedZone
      : DEFAULT_ANALYTICS_TIMEZONE;
  if (requestedZone && timezone !== requestedZone) {
    errors.push(`Unknown timezone "${requestedZone}"; showing ${DEFAULT_ANALYTICS_TIMEZONE}.`);
  }

  const today = localDateOf(now, timezone);
  const rawPreset = input.preset?.trim() || '';
  let preset: RangePreset =
    rawPreset && (RANGE_PRESETS as readonly string[]).includes(rawPreset)
      ? (rawPreset as RangePreset)
      : fallbackPreset;
  if (rawPreset && !(RANGE_PRESETS as readonly string[]).includes(rawPreset)) {
    errors.push(`Unknown range "${rawPreset}"; showing the default range.`);
  }

  const rawFrom = input.from?.trim() || '';
  const rawTo = input.to?.trim() || '';

  if (rawFrom || rawTo) {
    if (!rawFrom || !rawTo) {
      errors.push('A custom range needs both a start and an end date.');
      preset = fallbackPreset;
    } else if (!isRealDate(rawFrom) || !isRealDate(rawTo)) {
      errors.push('Dates must be real calendar dates in YYYY-MM-DD form.');
      preset = fallbackPreset;
    } else if (rawFrom > rawTo) {
      errors.push('The start date is after the end date.');
      preset = fallbackPreset;
    } else if (daysBetween(rawFrom, rawTo) > MAX_RANGE_DAYS) {
      const clamped = addLocalDays(rawFrom, MAX_RANGE_DAYS - 1);
      errors.push(
        `Ranges are limited to ${MAX_RANGE_DAYS} days; the end date was reduced to ${clamped}.`,
      );
      return {
        range: buildRange({ preset: 'custom', timezone, fromDate: rawFrom, toDate: clamped }),
        error: errors.join(' '),
      };
    } else {
      return {
        range: buildRange({ preset: 'custom', timezone, fromDate: rawFrom, toDate: rawTo }),
        error: errors.length ? errors.join(' ') : null,
      };
    }
  }

  const fromDate = presetStart(today, preset);
  return {
    range: buildRange({ preset, timezone, fromDate, toDate: today }),
    error: errors.length ? errors.join(' ') : null,
  };
}

export type RangeBounds = { start: Date | null; endExclusive: Date };

export function rangeBounds(range: AnalyticsRange): RangeBounds {
  return { start: range.start, endExclusive: range.endExclusive };
}

/** Query-string form of a range, so links and exports carry the same window. */
export function rangeQuery(range: AnalyticsRange): Record<string, string> {
  const query: Record<string, string> = { preset: range.preset, timezone: range.timezone };
  if (range.preset === 'custom' && range.fromDate) {
    query.from = range.fromDate;
    query.to = range.toDate;
  }
  return query;
}

export type Bucket = 'day' | 'week' | 'month';

/** Coarse enough that a series never renders hundreds of bars. */
export function chooseBucket(range: AnalyticsRange): Bucket {
  if (!range.fromDate) return 'month';
  const days = daysBetween(range.fromDate, range.toDate);
  if (days <= 31) return 'day';
  if (days <= 180) return 'week';
  return 'month';
}
