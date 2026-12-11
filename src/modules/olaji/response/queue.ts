import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  integrationClients,
  integrationTokens,
  riskFindings,
  securityAlerts,
  securityCases,
  securityRecoveryTasks,
  securityResponseApprovals,
  securityResponseProposals,
  sessions,
  users,
} from '@/server/db/schema';
import type { SecurityResponseStatus } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { RESPONSE_POLICY } from './catalogue';
import {
  countOverdueContainments,
  countOpenRecoveryTasks,
  processDueContainments,
} from './containment';
import {
  countFailedProposals,
  executeResponseProposal,
  listRunnableProposals,
  recoverStaleExecutionClaims,
} from './execution';
import {
  expireResponseProposal,
  listDueExpiries,
  listProposalActivity,
  listProposalApprovals,
  listProposals,
  loadProposal,
  responseCounts,
} from './proposals';

/**
 * Reads for the response console and the bounded work the maintenance runner
 * performs. Nothing here decides anything: the decisions live in `proposals.ts`
 * and `execution.ts`.
 */

export async function loadProposalDetail(db: AppDatabase, proposalId: string) {
  const requester = alias(users, 'requester');
  const [row] = await db
    .select({
      proposal: securityResponseProposals,
      requesterEmail: requester.email,
      requesterName: requester.displayName,
      findingSignal: riskFindings.signalType,
      findingLevel: riskFindings.level,
      findingExplanation: riskFindings.explanation,
      caseReference: securityCases.reference,
      alertReference: securityAlerts.reference,
    })
    .from(securityResponseProposals)
    .leftJoin(requester, eq(requester.id, securityResponseProposals.requestedByUserId))
    .leftJoin(riskFindings, eq(riskFindings.id, securityResponseProposals.findingId))
    .leftJoin(securityCases, eq(securityCases.id, securityResponseProposals.caseId))
    .leftJoin(securityAlerts, eq(securityAlerts.id, securityResponseProposals.alertId))
    .where(eq(securityResponseProposals.id, proposalId))
    .limit(1);

  if (!row) return null;

  const approver = alias(users, 'approver');
  const [approvals, activity, tasks] = await Promise.all([
    db
      .select({
        id: securityResponseApprovals.id,
        decision: securityResponseApprovals.decision,
        reason: securityResponseApprovals.reason,
        payloadHash: securityResponseApprovals.payloadHash,
        decidedAt: securityResponseApprovals.decidedAt,
        approverEmail: approver.email,
        approverName: approver.displayName,
      })
      .from(securityResponseApprovals)
      .leftJoin(approver, eq(approver.id, securityResponseApprovals.approverUserId))
      .where(eq(securityResponseApprovals.proposalId, proposalId))
      .orderBy(asc(securityResponseApprovals.decidedAt)),
    listProposalActivity(db, proposalId),
    db
      .select()
      .from(securityRecoveryTasks)
      .where(eq(securityRecoveryTasks.proposalId, proposalId))
      .limit(1),
  ]);

  const actors = alias(users, 'actor');
  const actorIds = [
    ...new Set(activity.map((entry) => entry.actorUserId).filter(Boolean)),
  ] as string[];
  const actorRows =
    actorIds.length > 0
      ? await db
          .select({ id: actors.id, email: actors.email, displayName: actors.displayName })
          .from(actors)
          .where(inArray(actors.id, actorIds))
      : [];

  const actorById = new Map(actorRows.map((row2) => [row2.id, row2]));

  return {
    ...row,
    /** One clock reading for the page, so a deadline is not judged mid-render. */
    evaluatedAt: new Date(),
    approvals,
    activity: activity.map((entry) => ({
      ...entry,
      actorEmail: entry.actorUserId ? (actorById.get(entry.actorUserId)?.email ?? null) : null,
      actorName: entry.actorUserId ? (actorById.get(entry.actorUserId)?.displayName ?? null) : null,
    })),
    recoveryTask: tasks[0] ?? null,
  };
}

export async function listProposalQueue(
  db: AppDatabase,
  input: { status?: SecurityResponseStatus | null; limit?: number } = {},
) {
  const requester = alias(users, 'requester');
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);

  const base = db
    .select({
      id: securityResponseProposals.id,
      reference: securityResponseProposals.reference,
      action: securityResponseProposals.action,
      targetType: securityResponseProposals.targetType,
      targetLabel: securityResponseProposals.targetLabel,
      status: securityResponseProposals.status,
      requiredApprovals: securityResponseProposals.requiredApprovals,
      expiresAt: securityResponseProposals.expiresAt,
      executedAt: securityResponseProposals.executedAt,
      containmentUntil: securityResponseProposals.containmentUntil,
      recoveryState: securityResponseProposals.recoveryState,
      createdAt: securityResponseProposals.createdAt,
      requesterEmail: requester.email,
    })
    .from(securityResponseProposals)
    .leftJoin(requester, eq(requester.id, securityResponseProposals.requestedByUserId))
    .orderBy(desc(securityResponseProposals.createdAt))
    .limit(limit);

  if (input.status) {
    return base.where(eq(securityResponseProposals.status, input.status));
  }
  return base;
}

/**
 * Concrete targets a finding may justify addressing. Derived from the finding's
 * own subject, so the console never asks an operator to type an identifier and
 * never offers a target from an unrelated account.
 */
export async function listResponseCandidates(db: AppDatabase, findingId: string) {
  const [finding] = await db
    .select({
      id: riskFindings.id,
      subjectUserId: riskFindings.subjectUserId,
      subjectIntegrationId: riskFindings.subjectIntegrationId,
    })
    .from(riskFindings)
    .where(eq(riskFindings.id, findingId))
    .limit(1);

  if (!finding) return null;

  const sessionRows = finding.subjectUserId
    ? await db
        .select({
          id: sessions.id,
          createdAt: sessions.createdAt,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .where(and(eq(sessions.userId, finding.subjectUserId), isNull(sessions.revokedAt)))
        .orderBy(desc(sessions.createdAt))
        .limit(10)
    : [];

  const account = finding.subjectUserId
    ? ((
        await db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(eq(users.id, finding.subjectUserId))
          .limit(1)
      )[0] ?? null)
    : null;

  const tokenRows = finding.subjectIntegrationId
    ? await db
        .select({
          id: integrationTokens.id,
          name: integrationTokens.name,
          prefix: integrationTokens.tokenPrefix,
        })
        .from(integrationTokens)
        .where(
          and(
            eq(integrationTokens.clientId, finding.subjectIntegrationId),
            isNull(integrationTokens.revokedAt),
          ),
        )
        .orderBy(desc(integrationTokens.createdAt))
        .limit(10)
    : [];

  const principal = finding.subjectIntegrationId
    ? ((
        await db
          .select({
            id: integrationClients.id,
            slug: integrationClients.slug,
            status: integrationClients.status,
          })
          .from(integrationClients)
          .where(eq(integrationClients.id, finding.subjectIntegrationId))
          .limit(1)
      )[0] ?? null)
    : null;

  return { finding, sessions: sessionRows, account, tokens: tokenRows, principal };
}

export type ResponseSummary = {
  counts: Record<string, number>;
  openRecoveryTasks: number;
  overdueContainments: number;
  failed: number;
};

export async function responseSummary(db: AppDatabase, now = new Date()): Promise<ResponseSummary> {
  const [counts, openRecoveryTasks, overdueContainments, failed] = await Promise.all([
    responseCounts(db),
    countOpenRecoveryTasks(db),
    countOverdueContainments(db, now),
    countFailedProposals(db),
  ]);
  return { counts, openRecoveryTasks, overdueContainments, failed };
}

export type ResponseQueueReport = {
  expired: number;
  executed: number;
  executionFailed: number;
  claimsRecovered: number;
  claimsCompleted: number;
  containmentsSettled: number;
  recoveryTasksOpened: number;
  skipped: number;
};

/**
 * One bounded pass for the maintenance runner. Every step is idempotent and
 * isolated: a failing proposal is recorded as failed and the pass continues,
 * because one broken target must not stop the rest of the queue.
 */
export async function processResponseQueue(
  db: AppDatabase,
  input: { now?: Date; limit?: number; dryRun?: boolean } = {},
): Promise<ResponseQueueReport> {
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? RESPONSE_POLICY.batchSize, 1), 200);
  const report: ResponseQueueReport = {
    expired: 0,
    executed: 0,
    executionFailed: 0,
    claimsRecovered: 0,
    claimsCompleted: 0,
    containmentsSettled: 0,
    recoveryTasksOpened: 0,
    skipped: 0,
  };

  if (input.dryRun) {
    const [due, runnable, overdue] = await Promise.all([
      listDueExpiries(db, { now, limit }),
      listRunnableProposals(db, { now, limit }),
      countOverdueContainments(db, now),
    ]);
    report.expired = due.length;
    report.executed = runnable.length;
    report.containmentsSettled = overdue;
    return report;
  }

  const due = await listDueExpiries(db, { now, limit });
  for (const row of due) {
    if (await expireResponseProposal(db, { proposalId: row.id, now })) report.expired += 1;
  }

  const recovered = await recoverStaleExecutionClaims(db, { now, limit });
  report.claimsRecovered = recovered.released + recovered.failed;
  report.claimsCompleted = recovered.completed;

  const runnable = await listRunnableProposals(db, { now, limit });
  for (const row of runnable) {
    const outcome = await executeResponseProposal(db, {
      proposalId: row.id,
      trigger: 'maintenance',
      now,
    });
    if (outcome.ok) report.executed += 1;
    else if (outcome.code === 'forbidden' || outcome.code === 'expired') report.skipped += 1;
    else report.executionFailed += 1;
  }

  const containments = await processDueContainments(db, { now, limit });
  report.containmentsSettled = containments.observedActive;
  report.recoveryTasksOpened = containments.tasksOpened;

  return report;
}

/** Bounded read used by tests and by the console's "needs attention" block. */
export async function listProposalsNeedingAttention(db: AppDatabase, limit = 10) {
  return db
    .select({
      id: securityResponseProposals.id,
      reference: securityResponseProposals.reference,
      status: securityResponseProposals.status,
      failureReason: securityResponseProposals.failureReason,
      recoveryState: securityResponseProposals.recoveryState,
      containmentUntil: securityResponseProposals.containmentUntil,
    })
    .from(securityResponseProposals)
    .where(inArray(securityResponseProposals.status, ['failed', 'expired']))
    .orderBy(desc(securityResponseProposals.updatedAt))
    .limit(limit);
}

export async function proposalsAwaitingApprovalCount(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(securityResponseProposals)
    .where(eq(securityResponseProposals.status, 'submitted'));
  return Number(row?.total ?? 0);
}

export { listProposals, listProposalApprovals, loadProposal };
