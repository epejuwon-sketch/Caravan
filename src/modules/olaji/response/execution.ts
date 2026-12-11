import { and, asc, count, eq, isNull, lt } from 'drizzle-orm';
import { recordAuditEvent } from '@/modules/audit/audit';
import { revokeAllSessions, revokeSession } from '@/modules/identity/session-service';
import { assertSecurityManage } from '@/modules/olaji/access';
import { canPlatform, type Actor } from '@/modules/identity/permissions';
import { revokeIntegrationToken } from '@/modules/integration/tokens';
import { suspendIntegrationClient } from '@/modules/integration/clients';
import {
  integrationClients,
  integrationTokens,
  securityResponseApprovals,
  securityResponseProposals,
  sessions,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import {
  clampContainmentMinutes,
  findResponseAction,
  RESPONSE_POLICY,
  type ResponseActionDefinition,
} from './catalogue';
import {
  describeStateDifference,
  normaliseState,
  observeTarget,
  payloadHashMatches,
  sameState,
} from './payload';
import { appendResponseActivity, loadProposal, type ResponseOutcome } from './proposals';

/**
 * The single execution path.
 *
 * Everything that decides whether an action may run lives here, and every check
 * fails closed: a missing approval, a changed payload, an unreadable target, a
 * lost race or an expired window all stop the action rather than proceed on
 * assumption.
 *
 * Execution never invents an effect. The underlying module service performs the
 * change, and its return value is what gets recorded; a success is only written
 * after the target has been re-read and observed in the intended state.
 */

export type ExecutionTrigger = 'operator' | 'maintenance';

export type ExecutionInput = {
  proposalId: string;
  /** Present for an operator execution. Absent when the runner executes. */
  actor?: Actor | null;
  trigger: ExecutionTrigger;
  now?: Date;
};

type ApplyResult =
  | { ok: true; detail: Record<string, unknown>; observedAfter: Record<string, unknown> }
  | { ok: false; message: string };

export async function executeResponseProposal(
  db: AppDatabase,
  input: ExecutionInput,
): Promise<ResponseOutcome<{ status: 'completed'; containmentUntil: Date | null }>> {
  const now = input.now ?? new Date();

  if (input.trigger === 'operator') {
    if (!input.actor) {
      return { ok: false, code: 'forbidden', message: 'An operator execution needs an actor.' };
    }
    assertSecurityManage(input.actor);
  }

  const proposal = await loadProposal(db, input.proposalId);
  if (!proposal) return { ok: false, code: 'not_found', message: 'That proposal does not exist.' };

  const definition = findResponseAction(proposal.action);
  if (!definition) {
    return { ok: false, code: 'invalid', message: 'That action is no longer in the allowlist.' };
  }

  if (proposal.status === 'executing') {
    return {
      ok: false,
      code: 'conflict',
      message: 'This proposal is already being executed by another worker.',
    };
  }

  if (proposal.status !== 'approved') {
    return {
      ok: false,
      code: 'conflict',
      message: `Only an approved proposal can run; this one is ${proposal.status.replace('_', ' ')}.`,
    };
  }

  if (proposal.expiresAt && proposal.expiresAt <= now) {
    return {
      ok: false,
      code: 'expired',
      message: 'The approval window has closed. Submit a fresh proposal.',
    };
  }

  if (input.trigger === 'maintenance' && !definition.autoExecute) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'This action is executed by a person, not by the scheduler.',
    };
  }

  // The runner never substitutes for a permission. Actions that need one wait.
  if (input.trigger === 'maintenance' && definition.executorPermissions.length > 0) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'This action needs an operator who holds the underlying permission.',
    };
  }

  if (input.actor && input.actor.userId === proposal.requestedByUserId) {
    // Requesting and executing are different acts. An approver is not required
    // to execute, but the requester may not both ask for and carry out an action.
    return {
      ok: false,
      code: 'forbidden',
      message: 'The person who requested a response cannot also execute it.',
    };
  }

  if (input.actor) {
    for (const permission of definition.executorPermissions) {
      if (!permissionHeld(input.actor, permission)) {
        return {
          ok: false,
          code: 'forbidden',
          message: `Executing this action also needs the ${permission} permission.`,
        };
      }
    }
  }

  if (proposal.executionAttempts >= RESPONSE_POLICY.maxExecutionAttempts) {
    return {
      ok: false,
      code: 'conflict',
      message: 'This proposal has reached its execution attempt limit and needs a person.',
    };
  }

  // Claim. The conditional update is what makes two workers safe: only one can
  // move approved → executing.
  const claimed = await db
    .update(securityResponseProposals)
    .set({
      status: 'executing',
      executionClaimedAt: now,
      executionStartedAt: now,
      executionAttempts: proposal.executionAttempts + 1,
      executedByUserId: input.actor?.userId ?? null,
      updatedAt: now,
    })
    .where(
      and(
        eq(securityResponseProposals.id, proposal.id),
        eq(securityResponseProposals.status, 'approved'),
      ),
    )
    .returning({ id: securityResponseProposals.id });

  if (claimed.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      message: 'Another worker claimed this proposal first.',
    };
  }

  await appendResponseActivity(db, {
    proposalId: proposal.id,
    kind: 'execution_started',
    actorUserId: input.actor?.userId ?? null,
    note:
      input.trigger === 'maintenance'
        ? 'Claimed by the maintenance runner.'
        : 'Claimed by an operator.',
    now,
  });

  const fail = async (
    message: string,
    metadata: Record<string, unknown> = {},
    code: 'conflict' | 'stale_target' | 'forbidden' = 'conflict',
  ) => {
    await db
      .update(securityResponseProposals)
      .set({
        status: 'failed',
        failureReason: message.slice(0, 500),
        executionClaimedAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(securityResponseProposals.id, proposal.id),
          eq(securityResponseProposals.status, 'executing'),
        ),
      );

    await appendResponseActivity(db, {
      proposalId: proposal.id,
      kind: 'execution_failed',
      actorUserId: input.actor?.userId ?? null,
      note: message,
      metadata,
    });

    await recordAuditEvent(db, {
      actorType: input.actor ? 'user' : 'system',
      actorUserId: input.actor?.userId ?? null,
      action: 'security.response.failed',
      entityType: 'security_response_proposal',
      entityId: proposal.id,
      metadata: { reference: proposal.reference, action: proposal.action, reason: message },
    });

    return { ok: false as const, code, message };
  };

  // Integrity: the stored facts must still hash to the stored digest, and the
  // approvals must be bound to that digest.
  if (!payloadHashMatches(proposal)) {
    return fail('The proposal no longer matches its payload digest.');
  }

  const [approvalTally] = await db
    .select({ total: count() })
    .from(securityResponseApprovals)
    .where(
      and(
        eq(securityResponseApprovals.proposalId, proposal.id),
        eq(securityResponseApprovals.decision, 'approved'),
        eq(securityResponseApprovals.payloadHash, proposal.payloadHash),
      ),
    );

  if (Number(approvalTally?.total ?? 0) < proposal.requiredApprovals) {
    return fail('The required independent approvals are no longer present.');
  }

  // Target state, re-read now. Nothing is executed against a stale reading.
  const observation = await observeTarget(db, definition, proposal.targetId);
  if (!observation.ok) {
    return fail(`The target could not be read: ${observation.message}`);
  }

  const expected = normaliseState(proposal.expectedState);
  if (!sameState(expected, observation.state)) {
    return fail(
      `The target changed since this proposal was submitted (${describeStateDifference(
        expected,
        observation.state,
      )}). Nothing was executed.`,
      { observed: observation.state },
      'stale_target',
    );
  }

  if (observation.subjectPlatformRole === 'owner' && input.actor?.platformRole !== 'owner') {
    return fail('An owner account can only be addressed by an owner.');
  }

  const applied = await applyAction(db, definition, proposal, input.actor ?? null, now);
  if (!applied.ok) {
    return fail(applied.message);
  }

  const containmentMinutes = definition.containment
    ? clampContainmentMinutes(definition, proposal.containmentMinutes ?? null)
    : 0;
  const containmentUntil =
    containmentMinutes > 0 ? new Date(now.getTime() + containmentMinutes * 60 * 1000) : null;

  const updated = await db
    .update(securityResponseProposals)
    .set({
      status: 'completed',
      executedAt: now,
      executionClaimedAt: null,
      executionResult: applied.detail,
      containmentStartedAt: containmentUntil ? now : null,
      containmentUntil,
      recoveryState: definition.reversible ? 'pending' : 'not_required',
      updatedAt: now,
    })
    .where(
      and(
        eq(securityResponseProposals.id, proposal.id),
        eq(securityResponseProposals.status, 'executing'),
      ),
    )
    .returning({ id: securityResponseProposals.id });

  if (updated.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      message: 'The proposal changed while it was executing. The result was not recorded.',
    };
  }

  await appendResponseActivity(db, {
    proposalId: proposal.id,
    kind: 'executed',
    actorUserId: input.actor?.userId ?? null,
    note: containmentUntil
      ? `Applied. Contained until ${containmentUntil.toISOString()}.`
      : 'Applied.',
    metadata: { ...applied.detail, observedAfter: applied.observedAfter },
    now,
  });

  await recordAuditEvent(db, {
    actorType: input.actor ? 'user' : 'system',
    actorUserId: input.actor?.userId ?? null,
    action: 'security.response.executed',
    entityType: 'security_response_proposal',
    entityId: proposal.id,
    metadata: {
      reference: proposal.reference,
      action: proposal.action,
      targetType: proposal.targetType,
      targetId: proposal.targetId,
      trigger: input.trigger,
      containmentUntil: containmentUntil?.toISOString() ?? null,
    },
  });

  return { ok: true, status: 'completed', containmentUntil };
}

/**
 * Permissions come from the actor's role as read on this request, never from
 * the proposal or from whoever approved it. A missing permission is a refusal,
 * not an error to work around.
 */
function permissionHeld(actor: Actor, permission: string): boolean {
  return canPlatform(actor.platformRole, permission as never);
}

/* -------------------------------------------------------------------- applying */

async function applyAction(
  db: AppDatabase,
  definition: ResponseActionDefinition,
  proposal: {
    id: string;
    targetId: string;
    reason: string;
    reference: string;
  },
  actor: Actor | null,
  now: Date,
): Promise<ApplyResult> {
  switch (definition.action) {
    case 'session_revoke': {
      await revokeSession(db, proposal.targetId, 'admin_revoked', now);
      const observedAfter = await readSessionState(db, proposal.targetId);
      if (!observedAfter.revokedAt) {
        return {
          ok: false,
          message: 'The session service reported success but the row is unchanged.',
        };
      }
      return {
        ok: true,
        detail: { service: 'identity.revokeSession', sessionRevokedAt: observedAfter.revokedAt },
        observedAfter,
      };
    }

    case 'session_revoke_all': {
      const revoked = await revokeAllSessions(db, proposal.targetId, 'admin_revoked', { now });
      const observedAfter = await readSessionCount(db, proposal.targetId);
      if (observedAfter.activeSessions !== 0) {
        return {
          ok: false,
          message: `The account still has ${observedAfter.activeSessions} active session(s).`,
        };
      }
      return {
        ok: true,
        detail: { service: 'identity.revokeAllSessions', revoked },
        observedAfter,
      };
    }

    case 'integration_token_revoke': {
      if (!actor) {
        return { ok: false, message: 'Revoking a credential needs a signed-in operator.' };
      }
      const outcome = await revokeIntegrationToken(db, {
        actor,
        tokenId: proposal.targetId,
        reason: `Security response ${proposal.reference}`,
        now,
      });
      if (!outcome.ok) {
        return {
          ok: false,
          message:
            outcome.code === 'already_revoked'
              ? 'That token was already revoked by someone else.'
              : `The integration service refused the revocation (${outcome.code}).`,
        };
      }
      const observedAfter = await readTokenState(db, proposal.targetId);
      if (!observedAfter.revokedAt) {
        return { ok: false, message: 'The token is still live after the revocation call.' };
      }
      return {
        ok: true,
        detail: {
          service: 'integration.revokeIntegrationToken',
          revokedAt: observedAfter.revokedAt,
        },
        observedAfter,
      };
    }

    case 'integration_principal_suspend': {
      if (!actor) {
        return { ok: false, message: 'Suspending a principal needs a signed-in operator.' };
      }
      const outcome = await suspendIntegrationClient(db, {
        actor,
        clientId: proposal.targetId,
        reason: `Security response ${proposal.reference}`,
        now,
      });
      if (!outcome.ok) {
        return {
          ok: false,
          message:
            outcome.code === 'conflict'
              ? 'That principal was not active when the suspension was applied.'
              : `The integration service refused the suspension (${outcome.code}).`,
        };
      }
      const observedAfter = await readPrincipalState(db, proposal.targetId);
      if (observedAfter.status !== 'suspended') {
        return { ok: false, message: 'The principal is not suspended after the suspension call.' };
      }
      return {
        ok: true,
        detail: {
          service: 'integration.suspendIntegrationClient',
          suspendedAt: observedAfter.suspendedAt,
        },
        observedAfter,
      };
    }

    default:
      return { ok: false, message: 'That action has no supported execution path.' };
  }
}

async function readSessionState(db: AppDatabase, sessionId: string) {
  const [row] = await db
    .select({ revokedAt: sessions.revokedAt })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  return { revokedAt: row?.revokedAt ? row.revokedAt.toISOString() : null };
}

async function readSessionCount(db: AppDatabase, userId: string) {
  const [row] = await db
    .select({ total: count() })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  return { activeSessions: Number(row?.total ?? 0) };
}

async function readTokenState(db: AppDatabase, tokenId: string) {
  const [row] = await db
    .select({ revokedAt: integrationTokens.revokedAt })
    .from(integrationTokens)
    .where(eq(integrationTokens.id, tokenId))
    .limit(1);
  return { revokedAt: row?.revokedAt ? row.revokedAt.toISOString() : null };
}

async function readPrincipalState(db: AppDatabase, clientId: string) {
  const [row] = await db
    .select({ status: integrationClients.status, suspendedAt: integrationClients.suspendedAt })
    .from(integrationClients)
    .where(eq(integrationClients.id, clientId))
    .limit(1);
  return {
    status: row?.status ?? 'missing',
    suspendedAt: row?.suspendedAt ? row.suspendedAt.toISOString() : null,
  };
}

/* ------------------------------------------------------- abandoned executions */

/**
 * A worker that died between claiming and recording leaves a row in
 * `executing`. Recovery asks the target what actually happened rather than
 * guessing: if the intended state is present the proposal is completed with a
 * note, and if it is not, the claim is released for one more attempt.
 */
export async function recoverStaleExecutionClaims(
  db: AppDatabase,
  input: { now?: Date; limit?: number } = {},
): Promise<{ completed: number; released: number; failed: number }> {
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? RESPONSE_POLICY.batchSize, 1), 200);
  const cutoff = new Date(now.getTime() - RESPONSE_POLICY.claimTimeoutMinutes * 60 * 1000);

  const stale = await db
    .select({
      id: securityResponseProposals.id,
      action: securityResponseProposals.action,
      targetId: securityResponseProposals.targetId,
      reference: securityResponseProposals.reference,
      executionAttempts: securityResponseProposals.executionAttempts,
      expectedState: securityResponseProposals.expectedState,
    })
    .from(securityResponseProposals)
    .where(
      and(
        eq(securityResponseProposals.status, 'executing'),
        lt(securityResponseProposals.executionClaimedAt, cutoff),
      ),
    )
    .orderBy(asc(securityResponseProposals.executionClaimedAt))
    .limit(limit);

  let completed = 0;
  let released = 0;
  let failed = 0;

  for (const row of stale) {
    const definition = findResponseAction(row.action);
    if (!definition) {
      await markAbandonedFailed(db, row.id, 'The action is no longer in the allowlist.', now);
      failed += 1;
      continue;
    }

    const observation = await observeTarget(db, definition, row.targetId);
    const reached = observation.ok && reachedIntendedState(definition, observation.state);

    if (reached) {
      const recoveryContainment = definition.containment
        ? clampContainmentMinutes(definition, null)
        : 0;

      await db
        .update(securityResponseProposals)
        .set({
          status: 'completed',
          executedAt: now,
          executionClaimedAt: null,
          executionResult: { service: 'recovery', outcome: 'observed_after_claim' },
          containmentStartedAt: recoveryContainment > 0 ? now : null,
          containmentUntil:
            recoveryContainment > 0
              ? new Date(now.getTime() + recoveryContainment * 60 * 1000)
              : null,
          recoveryState: definition.reversible ? 'pending' : 'not_required',
          updatedAt: now,
        })
        .where(
          and(
            eq(securityResponseProposals.id, row.id),
            eq(securityResponseProposals.status, 'executing'),
          ),
        );
      await appendResponseActivity(db, {
        proposalId: row.id,
        kind: 'executed',
        note: 'The effect was already present when an interrupted execution was recovered.',
        metadata: { recovery: true },
        now,
      });
      await recordAuditEvent(db, {
        actorType: 'system',
        action: 'security.response.executed',
        entityType: 'security_response_proposal',
        entityId: row.id,
        metadata: { reference: row.reference, trigger: 'recovery' },
      });
      completed += 1;
      continue;
    }

    if (row.executionAttempts >= RESPONSE_POLICY.maxExecutionAttempts) {
      await markAbandonedFailed(
        db,
        row.id,
        'Execution was abandoned repeatedly and needs a person.',
        now,
      );
      failed += 1;
      continue;
    }

    const update = await db
      .update(securityResponseProposals)
      .set({ status: 'approved', executionClaimedAt: null, updatedAt: now })
      .where(
        and(
          eq(securityResponseProposals.id, row.id),
          eq(securityResponseProposals.status, 'executing'),
        ),
      )
      .returning({ id: securityResponseProposals.id });

    if (update.length > 0) {
      await appendResponseActivity(db, {
        proposalId: row.id,
        kind: 'note',
        note: 'An interrupted execution released its claim; the proposal is approved again.',
        now,
      });
      released += 1;
    }
  }

  return { completed, released, failed };
}

function reachedIntendedState(
  definition: ResponseActionDefinition,
  observed: Record<string, string | number | boolean | null>,
): boolean {
  switch (definition.action) {
    case 'session_revoke':
    case 'integration_token_revoke':
      return Boolean(observed.revokedAt);
    case 'session_revoke_all':
      return observed.activeSessions === 0;
    case 'integration_principal_suspend':
      return observed.status === 'suspended';
    default:
      return false;
  }
}

async function markAbandonedFailed(
  db: AppDatabase,
  proposalId: string,
  reason: string,
  now: Date,
): Promise<void> {
  await db
    .update(securityResponseProposals)
    .set({
      status: 'failed',
      failureReason: reason.slice(0, 500),
      executionClaimedAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(securityResponseProposals.id, proposalId),
        eq(securityResponseProposals.status, 'executing'),
      ),
    );
  await appendResponseActivity(db, {
    proposalId,
    kind: 'execution_failed',
    note: reason,
    now,
  });
}

/** Approved, unexpired, and runnable by the scheduler. Bounded read. */
export async function listRunnableProposals(db: AppDatabase, input: { now: Date; limit: number }) {
  return db
    .select({ id: securityResponseProposals.id, action: securityResponseProposals.action })
    .from(securityResponseProposals)
    .where(
      and(
        eq(securityResponseProposals.status, 'approved'),
        isNull(securityResponseProposals.executionClaimedAt),
        lt(securityResponseProposals.executionAttempts, RESPONSE_POLICY.maxExecutionAttempts),
      ),
    )
    .orderBy(asc(securityResponseProposals.decidedAt))
    .limit(input.limit);
}

export async function countFailedProposals(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(securityResponseProposals)
    .where(eq(securityResponseProposals.status, 'failed'));
  return Number(row?.total ?? 0);
}
