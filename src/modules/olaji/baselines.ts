import { and, count, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { securityEvents } from '@/server/db/schema';
import type { SecurityEventCategory } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';

/**
 * Behavioural baselines.
 *
 * A baseline is what one subject's own recent history looks like, expressed as
 * a few numbers: how many events they produced in a window of the same length
 * as the one being judged, how much that varied, and where the ordinary upper
 * edge sits. Nothing here is a risk score, and nothing here describes a person
 * beyond the count of events they already generated in CARAVAN's own modules.
 *
 * Four rules keep it honest:
 *
 * 1. **A baseline needs evidence.** Below `minWindows` observed windows or
 *    `minEvents` events, the baseline is `insufficient_sample` and no
 *    comparison may be made. A new account is not suspicious; it is unknown.
 * 2. **Missing data is not an anomaly.** A quiet window is a real zero. A
 *    subject with no history at all has no baseline, and is reported as such
 *    rather than scored.
 * 3. **No personal attributes.** The only inputs are event category, type,
 *    subject reference and time. IP addresses are stored as salted hashes and
 *    are never read here.
 * 4. **Deterministic.** Given the same rows the same numbers come out, because
 *    everything is plain arithmetic over integer counts.
 *
 * The expected band is mean + `bandSigmas` standard deviations, floored at the
 * median. It describes ordinary variation; it is not a significance test, and
 * no code here calls a deviation "statistically significant".
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export const BASELINE_LIMITS = {
  /** Windows of history a baseline needs before it may be used. */
  minWindows: 14,
  minEvents: 10,
  /** How far the ordinary band reaches above the mean, in standard deviations. */
  bandSigmas: 2,
  /** Longest baseline a single rule may ask for. */
  maxBaselineDays: 90,
} as const;

export type BaselineStatus = 'ready' | 'insufficient_sample' | 'no_activity';

export type BaselineSummary = {
  /** Number of windows of history the baseline rests on. */
  sampleWindows: number;
  sampleEvents: number;
  /** Events per window of the observed length. */
  windowMean: number;
  windowMedian: number;
  windowSd: number;
  /** Ordinary upper edge: mean + bandSigmas × sd, floored at the median. */
  upperBound: number;
  /** Highest window count actually observed. */
  windowMax: number;
};

export type Baseline = {
  status: BaselineStatus;
  metricKey: string;
  subjectId: string;
  /** Window length the numbers describe, in minutes. */
  windowMinutes: number;
  /** Explanation a reviewer can read without knowing what a standard deviation is. */
  explanation: string;
  summary: BaselineSummary | null;
  minWindows: number;
  minEvents: number;
};

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}

export function standardDeviation(values: readonly number[], mean: number): number {
  if (values.length < 2) return 0;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function describeWindow(minutes: number): string {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? 'a day' : `${days} days`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? 'an hour' : `${hours} hours`;
  }
  return `${minutes} minutes`;
}

/**
 * Turns a per-window count series into a summary, or explains why it cannot be
 * one. `counts` must contain one entry per window of history, zeros included.
 */
export function summariseBaseline(
  counts: readonly number[],
  options: { metricKey: string; subjectId: string; windowMinutes: number },
): Baseline {
  const sampleWindows = counts.length;
  const sampleEvents = counts.reduce((sum, value) => sum + value, 0);
  const base = {
    metricKey: options.metricKey,
    subjectId: options.subjectId,
    windowMinutes: options.windowMinutes,
    minWindows: BASELINE_LIMITS.minWindows,
    minEvents: BASELINE_LIMITS.minEvents,
  };

  if (sampleEvents === 0) {
    return {
      ...base,
      status: 'no_activity',
      summary: null,
      explanation: `This subject recorded no ${options.metricKey.replaceAll('_', ' ')} activity in the baseline period, so there is no normal pattern to compare against.`,
    };
  }

  if (sampleWindows < BASELINE_LIMITS.minWindows) {
    return {
      ...base,
      status: 'insufficient_sample',
      summary: null,
      explanation: `Only ${sampleWindows} window(s) of history are available; a baseline needs at least ${BASELINE_LIMITS.minWindows}.`,
    };
  }

  if (sampleEvents < BASELINE_LIMITS.minEvents) {
    return {
      ...base,
      status: 'insufficient_sample',
      summary: null,
      explanation: `${sampleEvents} event(s) across ${sampleWindows} windows is too little history to describe a normal pattern; at least ${BASELINE_LIMITS.minEvents} are needed.`,
    };
  }

  const windowMean = sampleEvents / sampleWindows;
  const windowSd = standardDeviation(counts, windowMean);
  const windowMedian = median(counts);
  const windowMax = Math.max(...counts);
  // The busiest window the subject has actually produced is part of the band on
  // purpose. A subject whose activity arrives in regular spikes has a small mean
  // and a wide spread, so a mean-plus-sigma bound would sit below their normal
  // peak and flag them for doing exactly what they always do. Requiring the
  // observation to clear the busiest window by `ratioFloor` keeps the rule
  // conservative; an account that has genuinely escalated is still caught, and
  // the absolute rules cover the behaviour that this makes insensitive.
  const upperBound = Math.max(
    windowMedian,
    windowMean + BASELINE_LIMITS.bandSigmas * windowSd,
    windowMax,
  );

  const summary: BaselineSummary = {
    sampleWindows,
    sampleEvents,
    windowMean: round1(windowMean),
    windowMedian: round1(windowMedian),
    windowSd: round1(windowSd),
    upperBound: round1(upperBound),
    windowMax,
  };

  return {
    ...base,
    status: 'ready',
    summary,
    explanation: `Over ${sampleWindows} windows of ${describeWindow(options.windowMinutes)}, this subject averaged ${round1(windowMean)} event(s) per window (median ${round1(windowMedian)}, busiest ${windowMax}); ordinary activity sits at or below about ${round1(upperBound)}.`,
  };
}

/** Start of the UTC day containing `instant`. Buckets and retention share it. */
export function startOfUtcDay(instant: Date): Date {
  const copy = new Date(instant.getTime());
  copy.setUTCHours(0, 0, 0, 0);
  return copy;
}

export type WindowBounds = {
  /** First instant counted in the observed window (inclusive). */
  observationStart: Date;
  /** End of the observed window (exclusive). */
  observationEnd: Date;
  /** First instant of the baseline period (inclusive). */
  baselineStart: Date;
  /** End of the baseline period (exclusive); equals `observationStart`. */
  baselineEnd: Date;
  /** Number of windows in the baseline period. */
  windowCount: number;
};

/**
 * Lays out the two windows a comparison needs. The baseline ends where the
 * observation begins, so the observed count is never part of its own baseline.
 * The baseline start is snapped to a UTC midnight so the window grid is stable
 * across runs and a re-run over the same clock reads the same rows.
 */
export function windowBounds(input: {
  now: Date;
  observationMinutes: number;
  baselineDays: number;
}): WindowBounds {
  const observationEnd = input.now;
  const observationStart = new Date(observationEnd.getTime() - input.observationMinutes * 60_000);
  const baselineEnd = observationStart;
  const snappedStart = startOfUtcDay(new Date(baselineEnd.getTime() - input.baselineDays * DAY_MS));
  const windowMs = input.observationMinutes * 60_000;
  const windowCount = Math.max(
    1,
    Math.floor((baselineEnd.getTime() - snappedStart.getTime()) / windowMs),
  );
  return {
    observationStart,
    observationEnd,
    baselineStart: snappedStart,
    baselineEnd,
    windowCount,
  };
}

/**
 * Event counts per subject per window of `windowMinutes`, for one metric.
 *
 * The bucket index is computed in SQL from the epoch difference against
 * `from`, so the grid is independent of the session timezone and of how the
 * driver decodes timestamps. Subjects with no events are absent from the map;
 * every returned series is zero-filled to the window count.
 */
export async function windowCountsBySubject(
  db: AppDatabase,
  input: {
    category: SecurityEventCategory;
    types: readonly string[];
    subject: 'user' | 'organisation' | 'integration';
    from: Date;
    to: Date;
    windowMinutes: number;
  },
): Promise<Map<string, number[]>> {
  const subjectColumn =
    input.subject === 'user'
      ? securityEvents.actorUserId
      : input.subject === 'organisation'
        ? securityEvents.organisationId
        : securityEvents.actorIntegrationId;

  const windowSeconds = input.windowMinutes * 60;
  // The grid is computed from epoch seconds against a numeric base, so the
  // bucket never depends on how the driver binds a timestamp.
  const baseEpoch = Math.floor(input.from.getTime() / 1000);
  const bucket = sql<number>`floor((extract(epoch from ${securityEvents.occurredAt}) - ${baseEpoch}) / ${windowSeconds})::int`;

  const rows = await db
    .select({ subjectId: subjectColumn, bucket, total: count() })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.category, input.category),
        inArray(securityEvents.type, [...input.types]),
        gte(securityEvents.occurredAt, input.from),
        lt(securityEvents.occurredAt, input.to),
      ),
    )
    // Grouped by output position: the bucket expression contains bound
    // parameters, and repeating it would not match the selected expression.
    .groupBy(subjectColumn, sql`2`);

  const windowCount = Math.max(
    1,
    Math.floor((input.to.getTime() - input.from.getTime()) / (input.windowMinutes * 60_000)),
  );

  const series = new Map<string, number[]>();
  for (const row of rows) {
    if (!row.subjectId) continue;
    const index = Number(row.bucket);
    if (!Number.isFinite(index) || index < 0 || index >= windowCount) continue;
    let values = series.get(row.subjectId);
    if (!values) {
      values = new Array<number>(windowCount).fill(0);
      series.set(row.subjectId, values);
    }
    values[index] = (values[index] ?? 0) + Number(row.total);
  }
  return series;
}

/** Event counts per subject inside one window, for one metric. */
export async function observedCountsBySubject(
  db: AppDatabase,
  input: {
    category: SecurityEventCategory;
    types: readonly string[];
    subject: 'user' | 'organisation' | 'integration';
    from: Date;
    to: Date;
  },
): Promise<Map<string, number>> {
  const subjectColumn =
    input.subject === 'user'
      ? securityEvents.actorUserId
      : input.subject === 'organisation'
        ? securityEvents.organisationId
        : securityEvents.actorIntegrationId;

  const rows = await db
    .select({ subjectId: subjectColumn, total: count() })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.category, input.category),
        inArray(securityEvents.type, [...input.types]),
        gte(securityEvents.occurredAt, input.from),
        lt(securityEvents.occurredAt, input.to),
      ),
    )
    .groupBy(subjectColumn);

  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.subjectId) continue;
    counts.set(row.subjectId, Number(row.total));
  }
  return counts;
}

/**
 * Counts and cites the events a subject produced in the observed window. The
 * ids are what a finding points at, so a reviewer opens the exact rows.
 */
export async function observedWindowEvents(
  db: AppDatabase,
  input: {
    category: SecurityEventCategory;
    types: readonly string[];
    subject: 'user' | 'organisation' | 'integration';
    subjectId: string;
    from: Date;
    to: Date;
    limit: number;
  },
): Promise<{ total: number; events: { id: string; type: string; occurredAt: Date }[] }> {
  const subjectColumn =
    input.subject === 'user'
      ? securityEvents.actorUserId
      : input.subject === 'organisation'
        ? securityEvents.organisationId
        : securityEvents.actorIntegrationId;

  const rows = await db
    .select({
      id: securityEvents.id,
      type: securityEvents.type,
      occurredAt: securityEvents.occurredAt,
      total: sql<number>`count(*) over ()`,
    })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.category, input.category),
        inArray(securityEvents.type, [...input.types]),
        eq(subjectColumn, input.subjectId),
        gte(securityEvents.occurredAt, input.from),
        lt(securityEvents.occurredAt, input.to),
      ),
    )
    .limit(input.limit);

  return {
    total: rows.length > 0 ? Number(rows[0]!.total) : 0,
    events: rows.map((row) => ({ id: row.id, type: row.type, occurredAt: row.occurredAt })),
  };
}
