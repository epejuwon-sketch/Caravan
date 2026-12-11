import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import type { AppDatabase } from '@/server/db/types';
import { assertSecurityManage } from './access';
import { openCase, type OpenCaseResult } from './cases';
import { syncSecurityEventsFromAudit, type AuditSyncReport } from './from-audit';
import {
  reviewFinding,
  runRiskEvaluation,
  type ReviewFindingResult,
  type RiskEvaluationReport,
} from './risk';

/**
 * The authorised OLAJI operations.
 *
 * Authorisation is enforced here *and* inside the services they call, so a
 * future API route or maintenance job that reaches `reviewFinding` directly
 * cannot skip it. Rate limiting lives here because it is a property of the
 * entry point, not of the data.
 */

export { assertSecurityManage, assertSecurityRead, canReadSecurity } from './access';

export type ProcessOutcome =
  | {
      ok: true;
      audit: AuditSyncReport;
      evaluation: RiskEvaluationReport;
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
    },
  });

  return { ok: true, audit, evaluation };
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
