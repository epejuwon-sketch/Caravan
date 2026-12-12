import { and, asc, count, eq, lte } from 'drizzle-orm';
import { recordAuditEvent } from '@/modules/audit/audit';
import { resumeIntegrationClient } from '@/modules/integration/clients';
import { assertSecurityManage } from '@/modules/olaji/access';
import { canPlatform, type Actor } from '@/modules/identity/permissions';
import {
  integrationClients,
  securityRecoveryTasks,
  securityResponseProposals,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { findResponseAction, RESPONSE_POLICY } from './catalogue';
import { appendResponseActivity, loadProposal, type ResponseOutcome } from './proposals';

/**
 * Containment and recovery.
 *
 * A reversible response carries a deadline. When the deadline passes, one of
 * three things is true, and OLAJI says which rather than assuming:
 *
 * 1. the target is already back in service (somebody else restored it);
 * 2. the target is exactly as this response left it, and a qualified person can
 *    restore it now;
 * 3. the target has been changed by another administrator, so restoring it
 *    would undo their decision — a person is asked instead.
 *
 * OLAJI never restores a principal by itself. The integration service requires
 * an authorised person to resume one, and a scheduler is not a person. The
 * runner therefore opens a restoration task at the deadline, and the task is
 * closed only by a human with the integration permission.
 */

export type RecoveryOutcome =
  | { ok: true; outcome: 'restored' | 'observed_active' }
  | { ok: false; code: 'forbidden' | 'not_found' | 'conflict' | 'conflicted'; message: string };

/**
 * Restores a contained proposal by hand. Compare-before-restore: the principal
 * is resumed only while it is still in the exact state this response created.
 */
export async function restoreContainedProposal(
  db: AppDatabase,
  input: { actor: Actor; proposalId: string; now?: Date },
): Promise<RecoveryOutcome> {
  assertSecurityManage(input.actor);

  const now = input.now ?? new Date();
  const proposal = await loadProposal(db, input.proposalId);
  if (!proposal) return { ok: false, code: 'not_found', message: 'That proposal does not exist.' };

  const definition = findResponseAction(proposal.action);
  if (!definition || !definition.reversible) {
    return {
      ok: false,
      code: 'conflict',
      message: 'This response is not reversible, so there is nothing to restore.',
    };
  }

  if (proposal.status !== 'completed') {
    return {
      ok: false,
      code: 'conflict',
      message: 'Only a completed response can be restored.',
    };
  }

  if (proposal.recoveryState === 'restored') {
    return { ok: false, code: 'conflict', message: 'This response was already restored.' };
  }

  for (const permission of definition.executorPermissions) {
    if (!canPlatform(input.actor.platformRole, permission)) {
      return {
        ok: false,
        code: 'forbidden',
        message: `Restoring this response needs the ${permission} permission.`,
      };
    }
  }

  if (definition.action !== 'integration_principal_suspend') {
    return {
      ok: false,
      code: 'conflict',
      message: 'This action has no supported restoration path.',
    };
  }

  const recordedSuspendedAt = readSuspendedAt(proposal.executionResult);
  const [principal] = await db
    .select({
      status: integrationClients.status,
      suspendedAt: integrationClients.suspendedAt,
    })
    .from(integrationClients)
    .where(eq(integrationClients.id, proposal.targetId))
    .limit(1);

  if (!principal) {
    await openRecoveryTask(db, {
      proposalId: proposal.id,
      targetType: proposal.targetType,
      targetId: proposal.targetId,
      reason:
        'The integration principal no longer exists, so the containment cannot be lifted. Decide whether the principal must be recreated.',
      now,
    });
    return {
      ok: false,
      code: 'conflicted',
      message:
        'That principal no longer exists; a recovery task records the decision that is needed.',
    };
  }

  // Somebody else already put it back. Record the fact, and do not claim the
  // restore as OLAJI's own work.
  if (principal.status === 'active') {
    await markRestored(db, proposal.id, { outcome: 'observed_active' }, now);
    await appendResponseActivity(db, {
      proposalId: proposal.id,
      kind: 'restored',
      actorUserId: input.actor.userId,
      note: 'The principal was already active. OLAJI did not issue the resume.',
      now,
    });
    return { ok: true, outcome: 'observed_active' };
  }

  if (principal.status !== 'suspended') {
    await openRecoveryTask(db, {
      proposalId: proposal.id,
      targetType: proposal.targetType,
      targetId: proposal.targetId,
      reason: `The principal is now ${principal.status}, which this response did not create. Decide by hand whether it may return.`,
      now,
    });
    return {
      ok: false,
      code: 'conflicted',
      message: 'That principal was revoked or otherwise changed; a person must decide.',
    };
  }

  const currentSuspendedAt = principal.suspendedAt ? principal.suspendedAt.toISOString() : null;
  if (recordedSuspendedAt && currentSuspendedAt && recordedSuspendedAt !== currentSuspendedAt) {
    await openRecoveryTask(db, {
      proposalId: proposal.id,
      targetType: proposal.targetType,
      targetId: proposal.targetId,
      reason:
        'Another administrator suspended this principal after this response did. Restoring it would undo their decision, so a person must decide.',
      now,
    });
    await appendResponseActivity(db, {
      proposalId: proposal.id,
      kind: 'restoration_conflict',
      actorUserId: input.actor.userId,
      note: 'The suspension timestamp no longer matches this response; restoration refused.',
      now,
    });
    return {
      ok: false,
      code: 'conflicted',
      message: 'The principal was suspended again by someone else. A recovery task records it.',
    };
  }

  const outcome = await resumeIntegrationClient(db, {
    actor: input.actor,
    clientId: proposal.targetId,
    now,
  });

  if (!outcome.ok) {
    await openRecoveryTask(db, {
      proposalId: proposal.id,
      targetType: proposal.targetType,
      targetId: proposal.targetId,
      reason: `The integration service refused the resume (${outcome.code}). Decide by hand.`,
      now,
    });
    return {
      ok: false,
      code: 'conflict',
      message: 'The integration service refused to resume that principal.',
    };
  }

  const [after] = await db
    .select({ status: integrationClients.status })
    .from(integrationClients)
    .where(eq(integrationClients.id, proposal.targetId))
    .limit(1);

  if (after?.status !== 'active') {
    await openRecoveryTask(db, {
      proposalId: proposal.id,
      targetType: proposal.targetType,
      targetId: proposal.targetId,
      reason: 'The resume call returned success but the principal is still not active.',
      now,
    });
    return {
      ok: false,
      code: 'conflict',
      message: 'The principal is still not active after the resume call.',
    };
  }

  await markRestored(db, proposal.id, { outcome: 'resumed', resumedAt: now.toISOString() }, now);
  await appendResponseActivity(db, {
    proposalId: proposal.id,
    kind: 'restored',
    actorUserId: input.actor.userId,
    note: 'Containment lifted; the principal is active again.',
    now,
  });
  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.response.restored',
    entityType: 'security_response_proposal',
    entityId: proposal.id,
    metadata: { reference: proposal.reference, action: proposal.action },
  });

  return { ok: true, outcome: 'restored' };
}

function readSuspendedAt(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const value = (result as Record<string, unknown>).suspendedAt;
  return typeof value === 'string' ? value : null;
}

async function markRestored(
  db: AppDatabase,
  proposalId: string,
  restorationResult: Record<string, unknown>,
  now: Date,
): Promise<void> {
  await db
    .update(securityResponseProposals)
    .set({
      recoveryState: 'restored',
      restoredAt: now,
      restorationResult,
      updatedAt: now,
    })
    .where(eq(securityResponseProposals.id, proposalId));
}

/**
 * Runs at the containment deadline. It never lifts a restriction itself; it
 * records the truth and opens the task that a qualified person must close.
 */
export async function processDueContainments(
  db: AppDatabase,
  input: { now?: Date; limit?: number } = {},
): Promise<{ observedActive: number; tasksOpened: number }> {
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? RESPONSE_POLICY.batchSize, 1), 200);

  const due = await db
    .select({
      id: securityResponseProposals.id,
      reference: securityResponseProposals.reference,
      targetId: securityResponseProposals.targetId,
      targetType: securityResponseProposals.targetType,
      action: securityResponseProposals.action,
    })
    .from(securityResponseProposals)
    .where(
      and(
        eq(securityResponseProposals.status, 'completed'),
        eq(securityResponseProposals.recoveryState, 'pending'),
        lte(securityResponseProposals.containmentUntil, now),
      ),
    )
    .orderBy(asc(securityResponseProposals.containmentUntil))
    .limit(limit);

  let observedActive = 0;
  let tasksOpened = 0;

  for (const row of due) {
    const [principal] = await db
      .select({ status: integrationClients.status })
      .from(integrationClients)
      .where(eq(integrationClients.id, row.targetId))
      .limit(1);

    if (principal?.status === 'active') {
      await markRestored(db, row.id, { outcome: 'observed_active' }, now);
      await appendResponseActivity(db, {
        proposalId: row.id,
        kind: 'restored',
        note: 'The containment window closed and the target was already active.',
        now,
      });
      observedActive += 1;
      continue;
    }

    const created = await openRecoveryTask(db, {
      proposalId: row.id,
      targetType: row.targetType,
      targetId: row.targetId,
      reason: `The containment window for ${row.reference} has closed. Resume the principal, or decide that it must stay stopped.`,
      now,
    });
    if (created) tasksOpened += 1;
  }

  return { observedActive, tasksOpened };
}

/** Idempotent: the unique index on proposal_id makes a second call a no-op. */
async function openRecoveryTask(
  db: AppDatabase,
  input: {
    proposalId: string;
    targetType: (typeof securityRecoveryTasks.$inferInsert)['targetType'];
    targetId: string;
    reason: string;
    now: Date;
  },
): Promise<boolean> {
  const inserted = await db
    .insert(securityRecoveryTasks)
    .values({
      proposalId: input.proposalId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason.slice(0, 2000),
      status: 'open',
      createdAt: input.now,
    })
    .onConflictDoNothing({ target: securityRecoveryTasks.proposalId })
    .returning({ id: securityRecoveryTasks.id });

  if (inserted.length === 0) return false;

  await db
    .update(securityResponseProposals)
    .set({ recoveryState: 'task_open', updatedAt: input.now })
    .where(eq(securityResponseProposals.id, input.proposalId));

  await appendResponseActivity(db, {
    proposalId: input.proposalId,
    kind: 'recovery_task_created',
    note: input.reason,
    now: input.now,
  });

  await recordAuditEvent(db, {
    actorType: 'system',
    action: 'security.response.recovery_task',
    entityType: 'security_response_proposal',
    entityId: input.proposalId,
    metadata: { reason: input.reason, targetId: input.targetId },
  });

  return true;
}

/** A person closes the task with a note after deciding what the principal should be. */
export async function completeRecoveryTask(
  db: AppDatabase,
  input: { actor: Actor; taskId: string; note: string; now?: Date },
): Promise<ResponseOutcome> {
  assertSecurityManage(input.actor);

  const note = input.note.trim();
  if (note.length < 10) {
    return { ok: false, code: 'invalid', message: 'Closing a recovery task needs a short note.' };
  }

  const now = input.now ?? new Date();
  const [task] = await db
    .select({
      id: securityRecoveryTasks.id,
      proposalId: securityRecoveryTasks.proposalId,
      status: securityRecoveryTasks.status,
    })
    .from(securityRecoveryTasks)
    .where(eq(securityRecoveryTasks.id, input.taskId))
    .limit(1);

  if (!task) return { ok: false, code: 'not_found', message: 'That recovery task does not exist.' };
  if (task.status !== 'open') {
    return { ok: false, code: 'conflict', message: 'That recovery task is already closed.' };
  }

  const [proposal] = await db
    .select({
      targetId: securityResponseProposals.targetId,
      action: securityResponseProposals.action,
    })
    .from(securityResponseProposals)
    .where(eq(securityResponseProposals.id, task.proposalId))
    .limit(1);

  const [principal] = proposal
    ? await db
        .select({ status: integrationClients.status })
        .from(integrationClients)
        .where(eq(integrationClients.id, proposal.targetId))
        .limit(1)
    : [];

  // The task is closed because a person decided. The proposal records what the
  // target actually looks like now, not what was hoped for.
  const activeAgain = principal?.status === 'active';

  await db.transaction(async (tx) => {
    await tx
      .update(securityRecoveryTasks)
      .set({
        status: 'done',
        resolvedByUserId: input.actor.userId,
        resolvedAt: now,
        resolutionNote: note.slice(0, 2000),
      })
      .where(eq(securityRecoveryTasks.id, task.id));

    await tx
      .update(securityResponseProposals)
      .set({
        recoveryState: activeAgain ? 'restored' : 'conflicted',
        restoredAt: activeAgain ? now : null,
        restorationResult: { outcome: activeAgain ? 'task_closed_active' : 'task_closed_stopped' },
        updatedAt: now,
      })
      .where(eq(securityResponseProposals.id, task.proposalId));
  });

  await appendResponseActivity(db, {
    proposalId: task.proposalId,
    kind: 'recovery_task_completed',
    actorUserId: input.actor.userId,
    note,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.response.recovery_task_completed',
    entityType: 'security_recovery_task',
    entityId: task.id,
    metadata: { proposalId: task.proposalId },
  });

  return { ok: true };
}

export async function listOpenRecoveryTasks(db: AppDatabase, limit = 25) {
  return db
    .select({
      id: securityRecoveryTasks.id,
      proposalId: securityRecoveryTasks.proposalId,
      targetType: securityRecoveryTasks.targetType,
      targetId: securityRecoveryTasks.targetId,
      reason: securityRecoveryTasks.reason,
      createdAt: securityRecoveryTasks.createdAt,
    })
    .from(securityRecoveryTasks)
    .where(eq(securityRecoveryTasks.status, 'open'))
    .orderBy(asc(securityRecoveryTasks.createdAt))
    .limit(limit);
}

export async function countOpenRecoveryTasks(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(securityRecoveryTasks)
    .where(eq(securityRecoveryTasks.status, 'open'));
  return Number(row?.total ?? 0);
}

/** Containment deadlines already passed but not yet processed. */
export async function countOverdueContainments(db: AppDatabase, now: Date): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(securityResponseProposals)
    .where(
      and(
        eq(securityResponseProposals.status, 'completed'),
        eq(securityResponseProposals.recoveryState, 'pending'),
        lte(securityResponseProposals.containmentUntil, now),
      ),
    );
  return Number(row?.total ?? 0);
}
