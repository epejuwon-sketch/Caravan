import { and, count, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { riskFindings, securityEvents } from '@/server/db/schema';
import type { SecurityEventCategory } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import {
  BASELINE_LIMITS,
  observedCountsBySubject,
  observedWindowEvents,
  summariseBaseline,
  windowBounds,
  windowCountsBySubject,
  type Baseline,
} from './baselines';
import { evaluatePolicy, policyDefinition, type SecurityPolicyDefinition } from './policy';
import { recordFinding, type RiskSubject } from './risk';
import { loadRuleSettings, ruleIsEnabled } from './rule-settings';

/**
 * Behavioural anomaly detection.
 *
 * Two deterministic methods, both explainable in a sentence:
 *
 * - **Baseline deviation.** A subject's activity in the observed window is
 *   compared with that subject's own pattern over the preceding weeks. It fires
 *   only when the subject has enough history for a baseline and the count
 *   exceeds the ordinary band by a fixed factor. A quiet account that suddenly
 *   produces a handful of events is the case this exists for; an account that
 *   always produces them is not.
 * - **Repeated sequence.** The same person reopening the same application more
 *   than once in a week. No baseline is needed because the repetition is the
 *   signal.
 *
 * Nothing here is a verdict. A finding says "this changed and here is by how
 * much"; a person decides what it means. Severity and confidence come from the
 * rule's own thresholds, and the confidence describes how sure the rule is that
 * the pattern is worth reading — never the probability of wrongdoing.
 */

export type AnomalyRuleBase = {
  readonly signalType: string;
  readonly policy: SecurityPolicyDefinition;
  readonly category: SecurityEventCategory;
  readonly types: readonly string[];
  readonly subject: RiskSubject;
  readonly describe: (context: {
    observed: number;
    subjectId: string;
    baseline?: Baseline;
  }) => string;
};

export type BaselineAnomalyRule = AnomalyRuleBase & {
  readonly kind: 'baseline';
  readonly observationMinutes: number;
  readonly baselineDays: number;
  /** Observed must exceed `ratioFloor` × the ordinary upper bound. */
  readonly ratioFloor: number;
  /** Absolute signals that already report this behaviour; the rule defers to them. */
  readonly coveredBy: readonly string[];
};

export type SequenceAnomalyRule = AnomalyRuleBase & {
  readonly kind: 'sequence';
  readonly windowMinutes: number;
  readonly minOccurrences: number;
};

export type AnomalyRule = BaselineAnomalyRule | SequenceAnomalyRule;

function policyFor(key: string): SecurityPolicyDefinition {
  const policy = policyDefinition(key);
  if (!policy) throw new Error(`Anomaly rule references unknown policy "${key}".`);
  return policy;
}

export const ANOMALY_RULES: readonly AnomalyRule[] = [
  {
    kind: 'baseline',
    signalType: 'baseline_auth_failure_spike',
    policy: policyFor('olaji.baseline.auth_failure_spike'),
    category: 'identity',
    types: ['identity.sign_in_failed'],
    subject: 'user',
    observationMinutes: 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: ['repeated_failed_sign_in'],
    describe: ({ observed, baseline }) =>
      `${observed} failed sign-in attempt(s) in the last hour, above this account's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_recovery_request_spike',
    policy: policyFor('olaji.baseline.recovery_request_spike'),
    category: 'identity',
    types: ['identity.password_reset_requested', 'identity.email_verification_requested'],
    subject: 'user',
    observationMinutes: 24 * 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: ['repeated_account_recovery_request'],
    describe: ({ observed, baseline }) =>
      `${observed} account recovery request(s) in the last day, above this account's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_document_replacement_spike',
    policy: policyFor('olaji.baseline.document_replacement_spike'),
    category: 'document',
    types: ['document.updated', 'document.deleted'],
    subject: 'user',
    observationMinutes: 24 * 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: ['repeated_document_replacement'],
    describe: ({ observed, baseline }) =>
      `${observed} document change(s) in the last day, above this account's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_privilege_change_spike',
    policy: policyFor('olaji.baseline.privilege_change_spike'),
    category: 'account',
    types: [
      'account.member_role_changed',
      'account.member_removed',
      'account.ownership_transferred',
    ],
    subject: 'organisation',
    observationMinutes: 24 * 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: ['repeated_organisation_privilege_change', 'repeated_organisation_ownership_change'],
    describe: ({ observed, baseline }) =>
      `${observed} membership, role or ownership change(s) in this organisation in the last day, above the organisation's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_webhook_rejection_spike',
    policy: policyFor('olaji.baseline.webhook_rejection_spike'),
    category: 'payment',
    types: ['payment.webhook_rejected'],
    subject: 'organisation',
    observationMinutes: 24 * 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: ['repeated_payment_webhook_rejection'],
    describe: ({ observed, baseline }) =>
      `${observed} rejected payment webhook(s) in this organisation in the last day, above the organisation's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_admin_action_spike',
    policy: policyFor('olaji.baseline.admin_action_spike'),
    category: 'administration',
    types: [
      'administration.platform_role_changed',
      'administration.organisation_viewed',
      'administration.analytics_exported',
    ],
    subject: 'user',
    observationMinutes: 24 * 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: [],
    describe: ({ observed, baseline }) =>
      `${observed} administrative action(s) in the last day, above this person's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_review_transition_spike',
    policy: policyFor('olaji.baseline.review_transition_spike'),
    category: 'application',
    types: [
      'application.status_changed',
      'application.review_completed',
      'application.review_reopened',
    ],
    subject: 'user',
    observationMinutes: 24 * 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: [],
    describe: ({ observed, baseline }) =>
      `${observed} application state change(s) in the last day, above this reviewer's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'baseline',
    signalType: 'baseline_integration_failure_spike',
    policy: policyFor('olaji.baseline.integration_failure_spike'),
    category: 'integration',
    types: ['integration.action_failed'],
    subject: 'integration',
    observationMinutes: 60,
    baselineDays: 28,
    ratioFloor: 1.5,
    coveredBy: [],
    describe: ({ observed, baseline }) =>
      `${observed} failed integration action(s) in the last hour, above this client's own normal pattern. ${baseline?.explanation ?? ''}`.trim(),
  },
  {
    kind: 'sequence',
    signalType: 'repeated_review_reopen',
    policy: policyFor('olaji.sequence.repeated_review_reopen'),
    category: 'application',
    types: ['application.review_reopened'],
    subject: 'user',
    windowMinutes: 7 * 24 * 60,
    minOccurrences: 2,
    describe: ({ observed }) =>
      `The same application was reopened ${observed} times by this reviewer in the last 7 days. A genuine correction explains a second review; repetition on one record is worth reading.`,
  },
];

export type AnomalyEvaluationReport = {
  ranAt: string;
  rulesEvaluated: number;
  rulesPaused: number;
  subjectsExamined: number;
  findingsCreated: number;
  /** Fired, but an absolute rule had already reported the same behaviour. */
  skippedCovered: number;
  /** The subject's own history was too thin to compare. */
  skippedInsufficientBaseline: number;
  failed: number;
  /** One line per rule that threw, so a failure is operable rather than silent. */
  failures: { rule: string; message: string }[];
};

const MAX_EVIDENCE = 20;

/**
 * Runs every enabled anomaly rule once.
 *
 * Bounded by `subjectLimit` subjects per rule (most active first, ties broken by
 * id so the choice is stable) and by the rule's own window. Two queries per
 * baseline rule, plus one evidence query per subject that actually fires.
 */
export async function runAnomalyEvaluation(
  db: AppDatabase,
  options: { now?: Date; subjectLimit?: number } = {},
): Promise<AnomalyEvaluationReport> {
  const now = options.now ?? new Date();
  const subjectLimit = Math.min(Math.max(options.subjectLimit ?? 200, 1), 1000);
  const settings = await loadRuleSettings(db);

  const report: AnomalyEvaluationReport = {
    ranAt: now.toISOString(),
    rulesEvaluated: 0,
    rulesPaused: 0,
    subjectsExamined: 0,
    findingsCreated: 0,
    skippedCovered: 0,
    skippedInsufficientBaseline: 0,
    failed: 0,
    failures: [],
  };

  for (const rule of ANOMALY_RULES) {
    if (!ruleIsEnabled(settings, rule.policy.key)) {
      report.rulesPaused += 1;
      continue;
    }
    report.rulesEvaluated += 1;

    try {
      if (rule.kind === 'baseline') {
        await evaluateBaselineRule(db, rule, { now, subjectLimit, report });
      } else {
        await evaluateSequenceRule(db, rule, { now, report });
      }
    } catch (error) {
      report.failed += 1;
      report.failures.push({
        rule: rule.signalType,
        message: error instanceof Error ? error.message : 'Unknown evaluation error.',
      });
    }
  }

  return report;
}

async function evaluateBaselineRule(
  db: AppDatabase,
  rule: BaselineAnomalyRule,
  context: { now: Date; subjectLimit: number; report: AnomalyEvaluationReport },
): Promise<void> {
  const { now, subjectLimit, report } = context;
  const bounds = windowBounds({
    now,
    observationMinutes: rule.observationMinutes,
    baselineDays: Math.min(rule.baselineDays, BASELINE_LIMITS.maxBaselineDays),
  });

  const [series, observed] = await Promise.all([
    windowCountsBySubject(db, {
      category: rule.category,
      types: rule.types,
      subject: rule.subject,
      from: bounds.baselineStart,
      to: bounds.baselineEnd,
      windowMinutes: rule.observationMinutes,
    }),
    observedCountsBySubject(db, {
      category: rule.category,
      types: rule.types,
      subject: rule.subject,
      from: bounds.observationStart,
      to: bounds.observationEnd,
    }),
  ]);

  const candidates = [...observed.entries()]
    .filter(([, total]) => total >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, subjectLimit);

  report.subjectsExamined += candidates.length;

  for (const [subjectId, observedCount] of candidates) {
    const baseline = summariseBaseline(series.get(subjectId) ?? [], {
      metricKey: rule.signalType,
      subjectId,
      windowMinutes: rule.observationMinutes,
    });

    // No history means no comparison. This is the common case for new accounts
    // and it must never produce a finding.
    if (baseline.status !== 'ready' || !baseline.summary) {
      report.skippedInsufficientBaseline += 1;
      continue;
    }

    if (observedCount <= baseline.summary.upperBound * rule.ratioFloor) continue;

    const decision = evaluatePolicy(rule.policy, {
      observedCount,
      evidenceCount: observedCount,
      trustLevels: ['authoritative'],
      humanReviewed: false,
    });
    if (!decision.matched) continue;

    if (await coveredByExistingFinding(db, rule, subjectId, bounds.observationStart)) {
      report.skippedCovered += 1;
      continue;
    }

    const evidence = await observedWindowEvents(db, {
      category: rule.category,
      types: rule.types,
      subject: rule.subject,
      subjectId,
      from: bounds.observationStart,
      to: bounds.observationEnd,
      limit: MAX_EVIDENCE,
    });
    if (evidence.total === 0) continue;

    const bucket = Math.floor(now.getTime() / (rule.observationMinutes * 60_000));
    const explanation = [
      rule.describe({ observed: observedCount, subjectId, baseline }),
      `Ordinary activity for this subject sits at or below ${baseline.summary.upperBound} in the same window.`,
      decision.reason,
    ].join(' ');

    const findingId = await recordFinding(
      db,
      {
        findingKey: `${rule.signalType}:${subjectId}:${bucket}`,
        signalType: rule.signalType,
        category: rule.category,
        level: decision.level,
        severity: decision.severity,
        confidence: decision.confidence,
        explanation: explanation.slice(0, 2000),
        subject: { type: rule.subject, id: subjectId },
        policyKey: decision.policyKey,
        policyVersion: decision.policyVersion,
        evidence: evidence.events,
        derivedEventType: 'abuse.behavioural_deviation',
        derivedMetadata: {
          observedTypes: rule.types,
          observedCount,
          baselineUpperBound: baseline.summary.upperBound,
          baselineWindowMean: baseline.summary.windowMean,
          observationMinutes: rule.observationMinutes,
          baselineDays: rule.baselineDays,
        },
      },
      now,
    );

    if (findingId) report.findingsCreated += 1;
  }
}

/**
 * True when an absolute rule has already reported this subject inside the
 * observed window. The baseline rule then says nothing, because a second
 * finding for one behaviour would double the reviewer's work and the alert
 * noise without adding evidence.
 */
async function coveredByExistingFinding(
  db: AppDatabase,
  rule: BaselineAnomalyRule,
  subjectId: string,
  since: Date,
): Promise<boolean> {
  if (rule.coveredBy.length === 0) return false;

  const subjectColumn =
    rule.subject === 'user'
      ? riskFindings.subjectUserId
      : rule.subject === 'organisation'
        ? riskFindings.subjectOrganisationId
        : riskFindings.subjectIntegrationId;

  const [row] = await db
    .select({ id: riskFindings.id })
    .from(riskFindings)
    .where(
      and(
        eq(subjectColumn, subjectId),
        inArray(riskFindings.signalType, [...rule.coveredBy]),
        gte(riskFindings.evaluatedAt, since),
      ),
    )
    .limit(1);

  return Boolean(row);
}

async function evaluateSequenceRule(
  db: AppDatabase,
  rule: SequenceAnomalyRule,
  context: { now: Date; report: AnomalyEvaluationReport },
): Promise<void> {
  const { now, report } = context;
  const windowStart = new Date(now.getTime() - rule.windowMinutes * 60_000);

  const groups = await db
    .select({
      subjectId: securityEvents.actorUserId,
      targetId: securityEvents.targetId,
      total: count(),
    })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.category, rule.category),
        inArray(securityEvents.type, [...rule.types]),
        gte(securityEvents.occurredAt, windowStart),
        lte(securityEvents.occurredAt, now),
      ),
    )
    .groupBy(securityEvents.actorUserId, securityEvents.targetId)
    .having(sql`count(*) >= ${rule.minOccurrences}`);

  report.subjectsExamined += groups.length;

  for (const group of groups) {
    if (!group.subjectId || !group.targetId) continue;
    const observedCount = Number(group.total);

    const decision = evaluatePolicy(rule.policy, {
      observedCount,
      evidenceCount: observedCount,
      trustLevels: ['authoritative'],
      humanReviewed: false,
    });
    if (!decision.matched) continue;

    const evidenceRows = await db
      .select({
        id: securityEvents.id,
        type: securityEvents.type,
        occurredAt: securityEvents.occurredAt,
      })
      .from(securityEvents)
      .where(
        and(
          eq(securityEvents.category, rule.category),
          inArray(securityEvents.type, [...rule.types]),
          eq(securityEvents.actorUserId, group.subjectId),
          eq(securityEvents.targetId, group.targetId),
          gte(securityEvents.occurredAt, windowStart),
          lte(securityEvents.occurredAt, now),
        ),
      )
      .limit(MAX_EVIDENCE);

    const weekBucket = Math.floor(now.getTime() / (rule.windowMinutes * 60_000));
    const findingId = await recordFinding(
      db,
      {
        findingKey: `${rule.signalType}:${group.subjectId}:${group.targetId}:${weekBucket}`,
        signalType: rule.signalType,
        category: rule.category,
        level: decision.level,
        severity: decision.severity,
        confidence: decision.confidence,
        explanation:
          `${rule.describe({ observed: observedCount, subjectId: group.subjectId })} ${decision.reason}`.slice(
            0,
            2000,
          ),
        subject: { type: 'user', id: group.subjectId },
        policyKey: decision.policyKey,
        policyVersion: decision.policyVersion,
        evidence: evidenceRows,
        derivedEventType: 'abuse.behavioural_deviation',
        derivedMetadata: {
          observedTypes: rule.types,
          observedCount,
          targetId: group.targetId,
          windowMinutes: rule.windowMinutes,
        },
      },
      now,
    );

    if (findingId) report.findingsCreated += 1;
  }
}
