/**
 * Date parsing for deadlines and opening dates.
 *
 * A date is only accepted when the source states day, month and year. A value
 * that could be day-first or month-first, or that names only a month, is
 * reported as ambiguous and never converted into a guess. Timezones are only
 * reported when the source names one.
 */

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const MONTH_PATTERN = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join("|");

export type DateStatus = "found" | "ambiguous" | "invalid" | "not_found";

export interface ParsedDate {
  readonly iso: string | null;
  readonly status: DateStatus;
  readonly raw: string | null;
  readonly timezoneHint: string | null;
  readonly reason?: string;
}

const NOT_FOUND: ParsedDate = {
  iso: null,
  status: "not_found",
  raw: null,
  timezoneHint: null,
};

function timezoneHint(text: string): string | null {
  const named = /\b(UTC|GMT|WAT|BST|CET|EST|PST|EAT|SAST)\b/i.exec(text);
  if (named) return named[1]!.toUpperCase();
  const offset = /(?:UTC|GMT)\s?([+-]\d{2}:?\d{2})/i.exec(text);
  return offset ? `UTC${offset[1]}` : null;
}

/**
 * A funding deadline outside this window is a parsing accident, not a date: a
 * number lifted from an amount ("£1016") or a page identifier. Keeping such a
 * value would put a nonsense closing date in front of a reviewer.
 */
const EARLIEST_YEAR = 2000;
const HORIZON_YEARS = 15;

function buildIso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (year < EARLIEST_YEAR || year > new Date().getUTCFullYear() + HORIZON_YEARS) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

function normaliseYear(raw: string): number {
  const value = Number(raw);
  if (raw.length === 2) return value > 69 ? 1900 + value : 2000 + value;
  return value;
}

export function parseDate(input: string): ParsedDate {
  const text = input.replace(/\s+/g, " ").trim();
  if (text.length === 0) return NOT_FOUND;
  const timezone = timezoneHint(text);

  const isoMatch = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (isoMatch) {
    const iso = buildIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return iso
      ? { iso, status: "found", raw: isoMatch[0], timezoneHint: timezone }
      : {
          iso: null,
          status: "invalid",
          raw: isoMatch[0],
          timezoneHint: timezone,
          reason: "not_a_calendar_date",
        };
  }

  const dayMonthYear = new RegExp(
    String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_PATTERN})\.?\s+(\d{4})\b`,
    "i",
  ).exec(text);
  if (dayMonthYear) {
    const month = MONTHS[dayMonthYear[2]!.toLowerCase()];
    const iso = buildIso(Number(dayMonthYear[3]), month ?? 0, Number(dayMonthYear[1]));
    return iso
      ? { iso, status: "found", raw: dayMonthYear[0], timezoneHint: timezone }
      : {
          iso: null,
          status: "invalid",
          raw: dayMonthYear[0],
          timezoneHint: timezone,
          reason: "not_a_calendar_date",
        };
  }

  const monthDayYear = new RegExp(
    String.raw`\b(${MONTH_PATTERN})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`,
    "i",
  ).exec(text);
  if (monthDayYear) {
    const month = MONTHS[monthDayYear[1]!.toLowerCase()];
    const iso = buildIso(Number(monthDayYear[3]), month ?? 0, Number(monthDayYear[2]));
    return iso
      ? { iso, status: "found", raw: monthDayYear[0], timezoneHint: timezone }
      : {
          iso: null,
          status: "invalid",
          raw: monthDayYear[0],
          timezoneHint: timezone,
          reason: "not_a_calendar_date",
        };
  }

  const numeric = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/.exec(text);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const year = normaliseYear(numeric[3]!);
    if (first > 12 && second <= 12) {
      const iso = buildIso(year, second, first);
      return iso
        ? { iso, status: "found", raw: numeric[0], timezoneHint: timezone }
        : {
            iso: null,
            status: "invalid",
            raw: numeric[0],
            timezoneHint: timezone,
            reason: "not_a_calendar_date",
          };
    }
    if (second > 12 && first <= 12) {
      const iso = buildIso(year, first, second);
      return iso
        ? { iso, status: "found", raw: numeric[0], timezoneHint: timezone }
        : {
            iso: null,
            status: "invalid",
            raw: numeric[0],
            timezoneHint: timezone,
            reason: "not_a_calendar_date",
          };
    }
    return {
      iso: null,
      status: "ambiguous",
      raw: numeric[0],
      timezoneHint: timezone,
      reason: "day_month_order_unstated",
    };
  }

  const yearFirst = /\b(\d{4})[/.](\d{1,2})[/.](\d{1,2})\b/.exec(text);
  if (yearFirst) {
    const iso = buildIso(
      Number(yearFirst[1]),
      Number(yearFirst[2]),
      Number(yearFirst[3]),
    );
    return iso
      ? { iso, status: "found", raw: yearFirst[0], timezoneHint: timezone }
      : {
          iso: null,
          status: "invalid",
          raw: yearFirst[0],
          timezoneHint: timezone,
          reason: "not_a_calendar_date",
        };
  }

  const monthYear = new RegExp(String.raw`\b(${MONTH_PATTERN})\.?\s+(\d{4})\b`, "i").exec(
    text,
  );
  if (monthYear) {
    return {
      iso: null,
      status: "ambiguous",
      raw: monthYear[0],
      timezoneHint: timezone,
      reason: "day_not_stated",
    };
  }

  if (/\b\d{4}\b/.test(text)) {
    return {
      iso: null,
      status: "ambiguous",
      raw: /\b\d{4}\b/.exec(text)![0],
      timezoneHint: timezone,
      reason: "day_and_month_not_stated",
    };
  }

  return NOT_FOUND;
}

const DEADLINE_CUES =
  /\b(deadline|closing date|closes(?:\s+on)?|applications?\s+close|apply\s+by|submission\s+deadline|due\s+date|last\s+date)\b/i;
const OPENING_CUES = /\b(opening\s+date|opens?(?:\s+on)?|applications?\s+opens?)\b/i;

/** Any date label, used to stop one label's date window at the next label. */
const ANY_DATE_LABEL =
  /\b(closing\s+date|closes?(?:\s+on)?|deadline|opening\s+date|opens?(?:\s+on)?|applications?\s+(?:close|closes|open|opens))\b/i;

/**
 * Reads the date that belongs to a label.
 *
 * The text after the label wins, because "Closing date: 31 March 2035" is the
 * common layout and a look-back window would otherwise pick up the opening date
 * printed just before it. The window stops at the next date label, so
 * "Opening date: 1 December 2015 … Closing date: 31 March 2030" cannot report
 * the closing date as the opening date. A short look-back is kept for the
 * reverse layout ("31 March 2035 (closing date)").
 *
 * Every occurrence of the label is tried, because page-wide text contains
 * incidental matches such as "opens in a new tab".
 */
function extractNearCue(text: string, cue: RegExp, window = 220): ParsedDate {
  const flags = cue.flags.includes("g") ? cue.flags : `${cue.flags}g`;
  const global = new RegExp(cue.source, flags);

  for (const match of text.matchAll(global)) {
    const labelEnd = (match.index ?? 0) + match[0].length;
    const slice = text.slice(labelEnd, labelEnd + window);
    const boundary = ANY_DATE_LABEL.exec(slice);
    const scoped =
      boundary && (boundary.index ?? 0) > 0 ? slice.slice(0, boundary.index) : slice;

    const after = parseDate(scoped);
    if (after.status !== "not_found") return after;

    const before = parseDate(
      text.slice(Math.max((match.index ?? 0) - 40, 0), match.index),
    );
    if (before.status !== "not_found") return before;
  }

  return NOT_FOUND;
}

/**
 * Converts a calendar date from a source into a timestamp.
 *
 * A closing date covers the whole day, so it is stored at the end of that day;
 * an opening date is stored at the start of it.
 */
export function isoDateToDate(iso: string, endOfDay: boolean): Date | null {
  const parsed = new Date(`${iso}T${endOfDay ? "23:59:59" : "00:00:00"}.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** A deadline is only reported when the source labels a date as one. */
export function extractDeadline(text: string): ParsedDate {
  return extractNearCue(text, DEADLINE_CUES);
}

export function extractOpeningDate(text: string): ParsedDate {
  return extractNearCue(text, OPENING_CUES);
}
