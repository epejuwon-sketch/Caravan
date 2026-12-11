import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import type { SecurityCaseStatus, RiskLevel } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { assertSecurityManage } from './access';
import {
  acknowledgeAlert,
  addAlertNote,
  assignAlert,
  deliverReadyAlerts,
  escalateAlert,
  linkAlertToCase,
  reopenAlert,
  resolveAlert,
  suppressAlert,
  type AlertOutcome,
  type DeliveryBatchReport,
} from './alert-workflow';
import { runAnomalyEvaluation, type AnomalyEvaluationReport } from './anomalies';
import { openCase, type OpenCaseResult } from './cases';
import {
  addCaseNote,
  assignCase,
  attachFindingToCase,
  detachFindingFromCase,
  transitionCase,
  updateCaseSeverity,
  type CaseOutcome,
} from './case-workflow';
import { syncSecurityEventsFromAudit, type AuditSyncReport } from './from-audit';
import {
  recordFindingOutcome,
  reviewFinding,
  runRiskEvaluation,
  type RecordOutcomeResult,
  type ReviewFindingResult,
  type RiskEvaluationReport,
} from './risk';
import { setRuleState, type SetRuleStateResult } from './rules';
import type { RiskReviewOutcome } from '@/server/db/schema/enums';

/**
 * The authorised OLAJI operations.
 *
 * Authorisation is enforced here *and* inside the services they call, so a
 * future API route or maintenance job that reaches `reviewFinding` directly
 * cannot skip it. Rate limiting lives here because it is a property of the
 * entry point, not of the data.
 */

export {
  assertSecurityManage,
  assertSecurityRead,
  canReadSecurity,
  canWriteSecurity,
} from './access';

export type ProcessOutcome =
  | {
      ok: true;
      audit: AuditSyncReport;
      evaluation: RiskEvaluationReport;
      anomalies: AnomalyEvaluationReport;
      delivery: DeliveryBatchReport;
    }
  | { ok: false; code: 'rate_limited' | 'unavailable'; message: string };

/**
 * Pulls new audit evidence into OLAJI and evaluates it.
 *
 * Bounded, idempotent and safe to repeat: the audit adapter keys events on the
 * audit row id, and findings are keyed on rule, subject and window. Pressing the
 * button twice in a row therefore records nothing twice.
 */
export async function processSecurityQueue(
  db: AppDatabase,
  input: { actor: Actor; now?: Date; since?: Date },
): Promise<ProcessOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.securityProcess,
    `user:${input.actor.userId}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const audit = await syncSecurityEventsFromAudit(db, { since: input.since, now });
  const evaluation = await runRiskEvaluation(db, { now });

  // Baseline comparisons run after the absolute rules so a baseline finding can
  // see, and defer to, one those rules just raised for the same behaviour.
  const anomalies = await runAnomalyEvaluation(db, { now });

  // Delivery runs in the same pass so a reviewer sees a new alert immediately.
  // It is bounded, and maintenance repeats it, so a failure here loses nothing.
  const delivery = await deliverReadyAlerts(db, { now });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.queue.processed',
    entityType: 'security_queue',
    metadata: {
      auditScanned: audit.scanned,
      inserted: audit.inserted,
      duplicates: audit.duplicate,
      rejected: audit.rejected.length,
      examined: evaluation.examined,
      findingsCreated: evaluation.findingsCreated,
      failed: evaluation.failed,
      anomalyRulesEvaluated: anomalies.rulesEvaluated,
      anomalyRulesPaused: anomalies.rulesPaused,
      anomalyFindingsCreated: anomalies.findingsCreated,
      anomalySkippedCovered: anomalies.skippedCovered,
      anomalySkippedInsufficientBaseline: anomalies.skippedInsufficientBaseline,
      anomalyFailed: anomalies.failed,
      alertsDelivered: delivery.delivered,
      alertsFailed: delivery.failed,
    },
  });

  return { ok: true, audit, evaluation, anomalies, delivery };
}

export async function recordFindingReview(
  db: AppDatabase,
  input: {
    actor: Actor;
    findingId: string;
    status: 'in_review' | 'confirmed' | 'dismissed';
    note: string;
    now?: Date;
  },
): Promise<ReviewFindingResult | { ok: false; code: 'rate_limited'; message: string }> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.securityAdminWrite,
    `user:${input.actor.userId}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  return reviewFinding(db, { ...input, now });
}

export async function createSecurityCase(
  db: AppDatabase,
  input: {
    actor: Actor;
    title: string;
    summary?: string;
    findingIds?: string[];
    now?: Date;
  },
): Promise<OpenCaseResult | { ok: false; code: 'rate_limited'; message: string }> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.securityAdminWrite,
    `user:${input.actor.userId}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  return openCase(db, { ...input, now });
}

/**
 * Every case mutation passes through here: authorisation, then a shared write
 * budget, then the service that owns the transition. Rate limiting lives at the
 * entry point so a stuck page cannot write a hundred timeline entries, while the
 * service keeps its own guard for any future caller.
 */
async function caseWrite<T extends { ok: boolean }>(
  db: AppDatabase,
  actor: Actor,
  now: Date,
  run: () => Promise<T>,
): Promise<T | { ok: false; code: 'rate_limited'; message: string }> {
  assertSecurityManage(actor);

  const limit = await consumeRateLimit(db, RATE_LIMITS.securityAdminWrite, `user:${actor.userId}`, {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  return run();
}

export function recordCaseAssignment(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; assigneeUserId: string | null; note: string; now?: Date },
): Promise<CaseOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return caseWrite(db, input.actor, now, () => assignCase(db, { ...input, now }));
}

export function recordCaseTransition(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; to: SecurityCaseStatus; note: string; now?: Date },
): Promise<CaseOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return caseWrite(db, input.actor, now, () => transitionCase(db, { ...input, now }));
}

export function recordCaseSeverity(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; severity: RiskLevel; note: string; now?: Date },
): Promise<CaseOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return caseWrite(db, input.actor, now, () => updateCaseSeverity(db, { ...input, now }));
}

export function recordCaseNote(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; body: string; now?: Date },
): Promise<CaseOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return caseWrite(db, input.actor, now, () => addCaseNote(db, { ...input, now }));
}

export function recordCaseFindingAttach(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; findingId: string; note?: string; now?: Date },
): Promise<CaseOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return caseWrite(db, input.actor, now, () => attachFindingToCase(db, { ...input, now }));
}

export function recordCaseFindingDetach(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; findingId: string; note: string; now?: Date },
): Promise<CaseOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return caseWrite(db, input.actor, now, () => detachFindingFromCase(db, { ...input, now }));
}

/**
 * Alert mutations share one write budget with case writes: both are staff
 * actions on security records, and the limit exists to bound a stuck page rather
 * than an attacker. Each service keeps its own guard for any other caller.
 */
async function alertWrite<T extends { ok: boolean }>(
  db: AppDatabase,
  actor: Actor,
  now: Date,
  run: () => Promise<T>,
): Promise<T | { ok: false; code: 'rate_limited'; message: string }> {
  assertSecurityManage(actor);

  const limit = await consumeRateLimit(db, RATE_LIMITS.securityAdminWrite, `user:${actor.userId}`, {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  return run();
}

export function recordAlertAcknowledgement(
  db: AppDatabase,
  input: {
    actor: Actor;
    alertId: string;
    note?: string;
    assigneeUserId?: string | null;
    now?: Date;
  },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => acknowledgeAlert(db, { ...input, now }));
}

export function recordAlertAssignment(
  db: AppDatabase,
  input: {
    actor: Actor;
    alertId: string;
    assigneeUserId: string | null;
    note: string;
    now?: Date;
  },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => assignAlert(db, { ...input, now }));
}

export function recordAlertNote(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; note: string; now?: Date },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => addAlertNote(db, { ...input, now }));
}

export function recordAlertEscalation(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; note: string; now?: Date },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => escalateAlert(db, { ...input, now }));
}

export function recordAlertResolution(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; resolution: string; now?: Date },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => resolveAlert(db, { ...input, now }));
}

export function recordAlertSuppression(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; reason: string; now?: Date },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => suppressAlert(db, { ...input, now }));
}

export function recordAlertReopen(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; note: string; now?: Date },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => reopenAlert(db, { ...input, now }));
}

export function recordAlertCaseLink(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; caseId: string; now?: Date },
): Promise<AlertOutcome | { ok: false; code: 'rate_limited'; message: string }> {
  const now = input.now ?? new Date();
  return alertWrite(db, input.actor, now, () => linkAlertToCase(db, { ...input, now }));
}

/** Records a reviewer's conclusion, with the write rate limit applied. */
export async function recordOutcome(
  db: AppDatabase,
  input: {
    actor: Actor;
    findingId: string;
    outcome: RiskReviewOutcome;
    note: string;
    now?: Date;
  },
): Promise<RecordOutcomeResult | { ok: false; code: 'rate_limited'; message: string }> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.securityAdminWrite,
    `user:${input.actor.userId}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  return recordFindingOutcome(db, { ...input, now });
}

/**
 * Pauses or resumes a rule. Pausing is the only runtime rule change, so it is
 * rate-limited like any other security write and always audited.
 */
export async function changeRuleState(
  db: AppDatabase,
  input: {
    actor: Actor;
    ruleKey: string;
    enabled: boolean;
    reason: string;
    now?: Date;
  },
): Promise<SetRuleStateResult | { ok: false; code: 'rate_limited'; message: string }> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.securityAdminWrite,
    `user:${input.actor.userId}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  return setRuleState(db, { ...input, now });
}
