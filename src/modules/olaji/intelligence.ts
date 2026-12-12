import { and, count, eq, gte, isNotNull, lt, sql } from 'drizzle-orm';
import {
  riskFindings,
  securityAlerts,
  securityCaseActivity,
  securityCases,
  securityEventProcessing,
  securityEvents,
} from '@/server/db/schema';
import type { RiskLevel, RiskReviewOutcome } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import {
  parseAnalyticsRange,
  rangeBounds,
  type AnalyticsRange,
  type RangeInput,
} from '@/modules/analytics/range';
import { MIN_AGGREGATE_COHORT, canReportCohort } from '@/modules/analytics/privacy';
import { ANOMALY_RULES } from './anomalies';
import { RISK_RULES } from './risk';

/**
 * Security intelligence reporting.
 *
 * Every number here is counted from stored rows inside one timezone-aware date
 * range. There is no sample data, no extrapolation and no synthesised trend: if
 * the window holds nothing, the report says zero.
 *
 * Two privacy rules apply to the rule-quality table. A rule whose findings are
 * few is not broken down at all — with two findings, "one was benign" describes
 * an individual case rather than the rule — and per-rule outcome counts are
 * only shown once the rule has at least `MIN_AGGREGATE_COHORT` reviewed
 * findings. The suppressed total is still reported, so the page never silently
 * loses rows.
 *
 * Queries are bounded: the range is capped by the shared analytics parser, the
 * per-rule table covers only rules this build ships, and the detection series
 * is bucketed by day over the range.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const REVIEW_OUTCOMES: readonly RiskReviewOutcome[] = [
  'confirmed_violation',
  'benign',
  'insufficient_evidence',
  'duplicate',
  'needs_investigation',
];

export const REVIEW_LEVELS: readonly RiskLevel[] = [
  'critical',
  'high',
  'medium',
  'low',
  'informational',
];

export type OutcomeCount = { outcome: RiskReviewOutcome; count: number };

export type RuleQuality = {
  signalType: string;
  name: string;
  kind: 'threshold' | 'baseline' | 'sequence';
  findings: number;
  reviewed: number;
  /** Counts per outcome, present only when the cohort threshold is met. */
  outcomes: OutcomeCount[] | null;
  /** Share of reviewed findings closed as benign or duplicate, as a percentage. */
  benignShare: number | null;
  /** True when the rule had findings but too few reviewed ones to break down. */
  suppressed: boolean;
};

export type DetectionDay = { date: string; findings: number; events: number };

export type SecurityIntelligence = {
  generatedAt: Date;
  range: AnalyticsRange;
  rangeError: string | null;
  cohortThreshold: number;
  findings: {
    total: number;
    byLevel: { level: RiskLevel; count: number }[];
    byRule: { signalType: string; count: number }[];
    reviewed: number;
    outcomes: OutcomeCount[];
    awaitingReview: number;
  };
  detection: DetectionDay[];
  alerts: {
    raised: number;
    acknowledged: number;
    escalated: number;
    medianAckMinutes: number | null;
    medianResolveMinutes: number | null;
    deliveryFailures: number;
  };
  cases: {
    opened: number;
    closed: number;
    medianCloseHours: number | null;
    notes: number;
  };
  health: {
    pending: number;
    failed: number;
    oldestPendingAt: Date | null;
  };
  rules: RuleQuality[];
  suppressedRules: number;
};

export type IntelligenceInput = RangeInput & { now?: Date };

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

/** Bucket key for the detection series: the UTC day of the finding. */
function utcDayKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export async function loadSecurityIntelligence(
  db: AppDatabase,
  input: IntelligenceInput = {},
): Promise<SecurityIntelligence> {
  const now = input.now ?? new Date();
  const { range, error } = parseAnalyticsRange(
    { preset: input.preset, from: input.from, to: input.to, timezone: input.timezone },
    now,
  );
  const { start, endExclusive } = rangeBounds(range);

  const findingWindow = start
    ? and(gte(riskFindings.evaluatedAt, start), lt(riskFindings.evaluatedAt, endExclusive))
    : lt(riskFindings.evaluatedAt, endExclusive);
  const alertWindow = start
    ? and(gte(securityAlerts.createdAt, start), lt(securityAlerts.createdAt, endExclusive))
    : lt(securityAlerts.createdAt, endExclusive);
  const caseWindow = start
    ? and(gte(securityCases.openedAt, start), lt(securityCases.openedAt, endExclusive))
    : lt(securityCases.openedAt, endExclusive);
  const eventWindow = start
    ? and(gte(securityEvents.occurredAt, start), lt(securityEvents.occurredAt, endExclusive))
    : lt(securityEvents.occurredAt, endExclusive);

  const [
    findingTotal,
    byLevel,
    byRule,
    outcomeRows,
    reviewedTotal,
    awaitingReview,
    detectionRows,
    alertTotals,
    ackTimes,
    resolveTimes,
    caseTotals,
    caseCloseTimes,
    caseNoteTotal,
    healthRows,
  ] = await Promise.all([
    db.select({ total: count() }).from(riskFindings).where(findingWindow),
    db
      .select({ level: riskFindings.level, total: count() })
      .from(riskFindings)
      .where(findingWindow)
      .groupBy(riskFindings.level),
    db
      .select({ signalType: riskFindings.signalType, total: count() })
      .from(riskFindings)
      .where(findingWindow)
      .groupBy(riskFindings.signalType),
    db
      .select({ outcome: riskFindings.reviewOutcome, total: count() })
      .from(riskFindings)
      .where(and(findingWindow, isNotNull(riskFindings.reviewOutcome)))
      .groupBy(riskFindings.reviewOutcome),
    db
      .select({ total: count() })
      .from(riskFindings)
      .where(and(findingWindow, isNotNull(riskFindings.reviewedAt))),
    db
      .select({ total: count() })
      .from(riskFindings)
      .where(and(findingWindow, eq(riskFindings.reviewStatus, 'open'))),
    db
      .select({
        day: sql<string>`to_char(date_trunc('day', ${riskFindings.evaluatedAt}), 'YYYY-MM-DD')`,
        total: count(),
      })
      .from(riskFindings)
      .where(findingWindow)
      .groupBy(sql`1`),
    db
      .select({
        raised: count(),
        acknowledged: sql<number>`count(*) filter (where ${securityAlerts.acknowledgedAt} is not null)`,
        escalated: sql<number>`count(*) filter (where ${securityAlerts.escalatedAt} is not null)`,
        deliveryFailures: sql<number>`count(*) filter (where ${securityAlerts.deliveryAttempts} > 0 and ${securityAlerts.deliveredAt} is null)`,
      })
      .from(securityAlerts)
      .where(alertWindow),
    db
      .select({
        median: sql<
          number | null
        >`percentile_cont(0.5) within group (order by extract(epoch from (${securityAlerts.acknowledgedAt} - ${securityAlerts.createdAt})))`,
      })
      .from(securityAlerts)
      .where(and(alertWindow, isNotNull(securityAlerts.acknowledgedAt))),
    db
      .select({
        median: sql<
          number | null
        >`percentile_cont(0.5) within group (order by extract(epoch from (${securityAlerts.resolvedAt} - ${securityAlerts.createdAt})))`,
      })
      .from(securityAlerts)
      .where(and(alertWindow, isNotNull(securityAlerts.resolvedAt))),
    db
      .select({
        opened: count(),
        closed: sql<number>`count(*) filter (where ${securityCases.closedAt} is not null)`,
      })
      .from(securityCases)
      .where(caseWindow),
    db
      .select({
        median: sql<
          number | null
        >`percentile_cont(0.5) within group (order by extract(epoch from (${securityCases.closedAt} - ${securityCases.openedAt})))`,
      })
      .from(securityCases)
      .where(and(caseWindow, isNotNull(securityCases.closedAt))),
    db
      .select({ total: count() })
      .from(securityCaseActivity)
      .where(
        start
          ? and(
              eq(securityCaseActivity.kind, 'note'),
              gte(securityCaseActivity.createdAt, start),
              lt(securityCaseActivity.createdAt, endExclusive),
            )
          : eq(securityCaseActivity.kind, 'note'),
      ),
    db
      .select({
        pending: sql<number>`count(*) filter (where ${securityEventProcessing.status} = 'pending')`,
        failed: sql<number>`count(*) filter (where ${securityEventProcessing.status} = 'failed')`,
        oldestPending: sql<
          string | null
        >`min(${securityEvents.occurredAt}) filter (where ${securityEventProcessing.status} = 'pending')`,
      })
      .from(securityEventProcessing)
      .innerJoin(securityEvents, eq(securityEvents.id, securityEventProcessing.eventId))
      .where(eventWindow),
  ]);

  const detectionByDay = new Map<string, number>();
  for (const row of detectionRows) {
    detectionByDay.set(row.day, Number(row.total));
  }
  const eventByDay = await db
    .select({
      day: sql<string>`to_char(date_trunc('day', ${securityEvents.occurredAt}), 'YYYY-MM-DD')`,
      total: count(),
    })
    .from(securityEvents)
    .where(eventWindow)
    .groupBy(sql`1`);

  const detection: DetectionDay[] = fillDays(range, now).map((date) => ({
    date,
    findings: detectionByDay.get(date) ?? 0,
    events: Number(eventByDay.find((row) => row.day === date)?.total ?? 0),
  }));

  const outcomes: OutcomeCount[] = REVIEW_OUTCOMES.map((outcome) => ({
    outcome,
    count: Number(outcomeRows.find((row) => row.outcome === outcome)?.total ?? 0),
  }));

  return {
    generatedAt: now,
    range,
    rangeError: error,
    cohortThreshold: MIN_AGGREGATE_COHORT,
    findings: {
      total: Number(findingTotal[0]?.total ?? 0),
      byLevel: REVIEW_LEVELS.map((level) => ({
        level,
        count: Number(byLevel.find((row) => row.level === level)?.total ?? 0),
      })),
      byRule: byRule
        .map((row) => ({ signalType: row.signalType, count: Number(row.total) }))
        .sort((a, b) => b.count - a.count),
      reviewed: Number(reviewedTotal[0]?.total ?? 0),
      outcomes,
      awaitingReview: Number(awaitingReview[0]?.total ?? 0),
    },
    detection,
    alerts: {
      raised: Number(alertTotals[0]?.raised ?? 0),
      acknowledged: Number(alertTotals[0]?.acknowledged ?? 0),
      escalated: Number(alertTotals[0]?.escalated ?? 0),
      medianAckMinutes: secondsToMinutes(ackTimes[0]?.median),
      medianResolveMinutes: secondsToMinutes(resolveTimes[0]?.median),
      deliveryFailures: Number(alertTotals[0]?.deliveryFailures ?? 0),
    },
    cases: {
      opened: Number(caseTotals[0]?.opened ?? 0),
      closed: Number(caseTotals[0]?.closed ?? 0),
      medianCloseHours: secondsToHours(caseCloseTimes[0]?.median),
      notes: Number(caseNoteTotal[0]?.total ?? 0),
    },
    health: {
      pending: Number(healthRows[0]?.pending ?? 0),
      failed: Number(healthRows[0]?.failed ?? 0),
      oldestPendingAt: toDate(healthRows[0]?.oldestPending),
    },
    ...buildRuleQuality(
      new Map(byRule.map((row) => [row.signalType, Number(row.total)])),
      new Map(
        (
          await db
            .select({
              signalType: riskFindings.signalType,
              reviewed: count(),
              benign: sql<number>`count(*) filter (where ${riskFindings.reviewOutcome} = 'benign')`,
              duplicate: sql<number>`count(*) filter (where ${riskFindings.reviewOutcome} = 'duplicate')`,
              confirmed: sql<number>`count(*) filter (where ${riskFindings.reviewOutcome} = 'confirmed_violation')`,
              insufficient: sql<number>`count(*) filter (where ${riskFindings.reviewOutcome} = 'insufficient_evidence')`,
              investigating: sql<number>`count(*) filter (where ${riskFindings.reviewOutcome} = 'needs_investigation')`,
            })
            .from(riskFindings)
            .where(and(findingWindow, isNotNull(riskFindings.reviewOutcome)))
            .groupBy(riskFindings.signalType)
        ).map((row) => [
          row.signalType,
          {
            reviewed: Number(row.reviewed),
            benign: Number(row.benign),
            duplicate: Number(row.duplicate),
            confirmed: Number(row.confirmed),
            insufficient: Number(row.insufficient),
            investigating: Number(row.investigating),
          },
        ]),
      ),
    ),
  };
}

function secondsToMinutes(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds / 6) / 10;
}

function secondsToHours(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds / 360) / 10;
}

/** Every UTC day inside the range, oldest first, so a quiet day renders as zero. */
function fillDays(range: AnalyticsRange, now: Date): string[] {
  const end = new Date(Math.min(range.endExclusive.getTime(), now.getTime()));
  const start = range.start ?? new Date(end.getTime() - 29 * DAY_MS);
  const days: string[] = [];
  for (
    let cursor = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()),
    );
    cursor.getTime() <= end.getTime() && days.length < 400;
    cursor = new Date(cursor.getTime() + DAY_MS)
  ) {
    days.push(utcDayKey(cursor));
  }
  return days;
}

type OutcomeTotals = {
  reviewed: number;
  benign: number;
  duplicate: number;
  confirmed: number;
  insufficient: number;
  investigating: number;
};

function buildRuleQuality(
  findingCounts: Map<string, number>,
  reviewed: Map<string, OutcomeTotals>,
): { rules: RuleQuality[]; suppressedRules: number } {
  const catalogue = new Map<string, { name: string; kind: RuleQuality['kind'] }>();
  for (const rule of RISK_RULES) {
    catalogue.set(rule.signalType, { name: rule.policy.name, kind: 'threshold' });
  }
  for (const rule of ANOMALY_RULES) {
    catalogue.set(rule.signalType, {
      name: rule.policy.name,
      kind: rule.kind === 'baseline' ? 'baseline' : 'sequence',
    });
  }

  const keys = new Set([...findingCounts.keys(), ...reviewed.keys()]);
  let suppressedRules = 0;

  const rules: RuleQuality[] = [...keys].map((signalType) => {
    const totals = reviewed.get(signalType);
    const findings = findingCounts.get(signalType) ?? 0;
    const reviewedCount = totals?.reviewed ?? 0;
    const suppress = reviewedCount > 0 && !canReportCohort(reviewedCount);
    if (suppress) suppressedRules += 1;

    const entry = catalogue.get(signalType);
    return {
      signalType,
      name: entry?.name ?? signalType.replaceAll('_', ' '),
      kind: entry?.kind ?? 'threshold',
      findings,
      reviewed: reviewedCount,
      outcomes: suppress || !totals ? null : outcomeList(totals),
      benignShare:
        suppress || !totals || totals.reviewed === 0
          ? null
          : Math.round(((totals.benign + totals.duplicate) / totals.reviewed) * 100),
      suppressed: suppress,
    };
  });

  return {
    rules: rules.sort(
      (a, b) => b.findings - a.findings || a.signalType.localeCompare(b.signalType),
    ),
    suppressedRules,
  };
}

function outcomeList(totals: OutcomeTotals): OutcomeCount[] {
  return [
    { outcome: 'confirmed_violation', count: totals.confirmed },
    { outcome: 'benign', count: totals.benign },
    { outcome: 'insufficient_evidence', count: totals.insufficient },
    { outcome: 'duplicate', count: totals.duplicate },
    { outcome: 'needs_investigation', count: totals.investigating },
  ];
}
