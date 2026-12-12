import { randomInt } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNotNull, lt } from 'drizzle-orm';
import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';
import { canPlatform, type Permission } from '@/modules/identity/permissions';
import {
  riskFindings,
  securityAlerts,
  securityCases,
  securityResponseActivity,
  securityResponseApprovals,
  securityResponseProposals,
} from '@/server/db/schema';
import type { SecurityResponseDecision, SecurityResponseStatus } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { assertSecurityApprove, assertSecurityManage } from '../access';
import {
  clampContainmentMinutes,
  findResponseAction,
  RESPONSE_POLICY,
  type ResponseActionDefinition,
} from './catalogue';
import { computePayloadHash, normaliseState, observeTarget, payloadHashMatches } from './payload';

/**
 * The proposal lifecycle.
 *
 * draft → submitted → approved | rejected → executing → completed | failed
 *                  ↘ expired                       ↘ reversed (reversible actions)
 *
 * Only two transitions are "decisions" (submit, approve/reject); the rest are
 * consequences. Every transition re-reads the row inside a conditional update,
 * so two browsers cannot both move the same proposal.
 */

export type ResponseFailureCode =
  'forbidden' | 'not_found' | 'invalid' | 'conflict' | 'expired' | 'stale_target';

export type ResponseFailure = { ok: false; code: ResponseFailureCode; message: string };

export type ResponseOutcome<T = object> = ({ ok: true } & T) | ResponseFailure;

const REFERENCE_PREFIX = 'RESP-';
const MAX_REFERENCE_ATTEMPTS = 5;

function candidateReference(): string {
  return `${REFERENCE_PREFIX}${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
}

export type AppendActivityInput = {
  proposalId: string;
  kind: (typeof securityResponseActivity.$inferInsert)['kind'];
  actorUserId?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
  now?: Date;
};

/** Timeline writer. Accepts a transaction so a transition and its entry commit together. */
export async function appendResponseActivity(
  db: Pick<AppDatabase, 'insert'>,
  input: AppendActivityInput,
): Promise<void> {
  await db.insert(securityResponseActivity).values({
    proposalId: input.proposalId,
    kind: input.kind,
    actorUserId: input.actorUserId ?? null,
    note: input.note ? input.note.slice(0, 2000) : null,
    metadata: (input.metadata ?? {}) as Record<string, unknown>,
    createdAt: input.now ?? new Date(),
  });
}

/* ------------------------------------------------------------------ creating */

export type CreateProposalInput = {
  actor: Actor;
  action: string;
  targetId: string;
  findingId: string;
  reason: string;
  evidenceRefs?: readonly string[];
  caseId?: string | null;
  alertId?: string | null;
  containmentMinutes?: number | null;
  now?: Date;
};

/**
 * Creates a draft. The target is read now, and the observed state becomes part
 * of the payload, so the approval screen and the execution check describe the
 * same facts. Nothing is frozen yet: a draft may be submitted once.
 */
export async function createResponseProposal(
  db: AppDatabase,
  input: CreateProposalInput,
): Promise<ResponseOutcome<{ id: string; reference: string }>> {
  assertSecurityManage(input.actor);

  const definition = findResponseAction(input.action);
  if (!definition) {
    return {
      ok: false,
      code: 'invalid',
      message: 'That response action is not in the allowlist, so it cannot be proposed.',
    };
  }

  const reason = input.reason.trim();
  if (reason.length < RESPONSE_POLICY.minReasonLength) {
    return {
      ok: false,
      code: 'invalid',
      message: `A proposal needs a reason of at least ${RESPONSE_POLICY.minReasonLength} characters.`,
    };
  }
  if (reason.length > 2000) {
    return { ok: false, code: 'invalid', message: 'That reason is too long (2,000 maximum).' };
  }

  const evidence = (input.evidenceRefs ?? [])
    .map((reference) => reference.trim())
    .filter((reference) => reference.length > 0 && reference.length <= 120)
    .slice(0, 20);

  const [finding] = await db
    .select({
      id: riskFindings.id,
      subjectUserId: riskFindings.subjectUserId,
      subjectOrganisationId: riskFindings.subjectOrganisationId,
    })
    .from(riskFindings)
    .where(eq(riskFindings.id, input.findingId))
    .limit(1);

  if (!finding) {
    return { ok: false, code: 'not_found', message: 'That finding does not exist.' };
  }

  if (input.caseId) {
    const [found] = await db
      .select({ id: securityCases.id })
      .from(securityCases)
      .where(eq(securityCases.id, input.caseId))
      .limit(1);
    if (!found) return { ok: false, code: 'not_found', message: 'That case does not exist.' };
  }

  if (input.alertId) {
    const [found] = await db
      .select({ id: securityAlerts.id })
      .from(securityAlerts)
      .where(eq(securityAlerts.id, input.alertId))
      .limit(1);
    if (!found) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  }

  const observation = await observeTarget(db, definition, input.targetId);
  if (!observation.ok) {
    return { ok: false, code: 'not_found', message: observation.message };
  }

  const ownership = await checkOwnerGuard(input.actor, observation.subjectPlatformRole);
  if (ownership) return ownership;

  const state = normaliseState(observation.state);
  const payloadHash = computePayloadHash({
    action: definition.action,
    targetType: definition.targetType,
    targetId: input.targetId,
    subjectUserId: observation.subjectUserId,
    expectedState: state,
  });

  const now = input.now ?? new Date();

  for (let attempt = 0; attempt < MAX_REFERENCE_ATTEMPTS; attempt += 1) {
    const reference = candidateReference();
    const inserted = await db
      .insert(securityResponseProposals)
      .values({
        reference,
        action: definition.action,
        targetType: definition.targetType,
        targetId: input.targetId,
        targetLabel: observation.label.slice(0, 200),
        subjectUserId: observation.subjectUserId,
        subjectOrganisationId: observation.subjectOrganisationId ?? finding.subjectOrganisationId,
        findingId: finding.id,
        caseId: input.caseId ?? null,
        alertId: input.alertId ?? null,
        reason,
        evidenceRefs: evidence,
        expectedState: state,
        payloadHash,
        requestedByUserId: input.actor.userId,
        requiredApprovals: definition.requiredApprovals,
        // The requested window is clamped to the catalogue here, so the screen
        // and the executor cannot disagree about how long containment lasts.
        containmentMinutes: definition.containment
          ? clampContainmentMinutes(definition, input.containmentMinutes)
          : null,
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: securityResponseProposals.reference })
      .returning({ id: securityResponseProposals.id });

    if (inserted.length === 0) continue;
    const proposalId = inserted[0]!.id;

    await appendResponseActivity(db, {
      proposalId,
      kind: 'created',
      actorUserId: input.actor.userId,
      note: reason,
      metadata: {
        action: definition.action,
        targetType: definition.targetType,
        requiredApprovals: definition.requiredApprovals,
      },
      now,
    });

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.response.proposed',
      entityType: 'security_response_proposal',
      entityId: proposalId,
      metadata: {
        reference,
        action: definition.action,
        targetType: definition.targetType,
        targetId: input.targetId,
        findingId: finding.id,
      },
    });

    return { ok: true, id: proposalId, reference };
  }

  return {
    ok: false,
    code: 'conflict',
    message: 'Could not allocate a response reference. Try again.',
  };
}

/**
 * An owner account may only be addressed by an owner. This mirrors the rule the
 * identity module already applies to status changes, and stops a compromised
 * admin account from using a security response to act on the owner.
 */
async function checkOwnerGuard(
  actor: Actor,
  subjectPlatformRole: string | null,
): Promise<ResponseFailure | null> {
  if (subjectPlatformRole === 'owner' && actor.platformRole !== 'owner') {
    return {
      ok: false,
      code: 'forbidden',
      message: 'An owner account can only be addressed by an owner.',
    };
  }
  return null;
}

/* ----------------------------------------------------------------- submitting */

/**
 * Freezes the proposal and opens its approval window. The target is re-read
 * first: a draft written an hour ago may describe a session that has since been
 * revoked, and approving a stale reading is exactly what must not happen.
 */
export async function submitResponseProposal(
  db: AppDatabase,
  input: { actor: Actor; proposalId: string; now?: Date },
): Promise<ResponseOutcome<{ expiresAt: Date }>> {
  assertSecurityManage(input.actor);

  const proposal = await loadProposal(db, input.proposalId);
  if (!proposal) return { ok: false, code: 'not_found', message: 'That proposal does not exist.' };
  if (proposal.status !== 'draft') {
    return {
      ok: false,
      code: 'conflict',
      message: 'Only a draft can be submitted, and this proposal has already left draft.',
    };
  }

  const definition = findResponseAction(proposal.action);
  if (!definition) {
    return { ok: false, code: 'invalid', message: 'That action is no longer in the allowlist.' };
  }

  const observation = await observeTarget(db, definition, proposal.targetId);
  if (!observation.ok) {
    return { ok: false, code: 'stale_target', message: observation.message };
  }

  const ownership = await checkOwnerGuard(input.actor, observation.subjectPlatformRole);
  if (ownership) return ownership;

  const now = input.now ?? new Date();
  const state = normaliseState(observation.state);
  const payloadHash = computePayloadHash({
    action: proposal.action,
    targetType: proposal.targetType,
    targetId: proposal.targetId,
    subjectUserId: observation.subjectUserId,
    expectedState: state,
  });
  const expiresAt = new Date(now.getTime() + RESPONSE_POLICY.approvalWindowMinutes * 60 * 1000);

  const updated = await db
    .update(securityResponseProposals)
    .set({
      status: 'submitted',
      submittedAt: now,
      expiresAt,
      expectedState: state,
      payloadHash,
      targetLabel: observation.label.slice(0, 200),
      subjectUserId: observation.subjectUserId,
      updatedAt: now,
    })
    .where(
      and(
        eq(securityResponseProposals.id, proposal.id),
        eq(securityResponseProposals.status, 'draft'),
      ),
    )
    .returning({ id: securityResponseProposals.id });

  if (updated.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      message: 'That proposal changed while you submitted it.',
    };
  }

  await appendResponseActivity(db, {
    proposalId: proposal.id,
    kind: 'submitted',
    actorUserId: input.actor.userId,
    note: `Submitted for approval; the window closes ${expiresAt.toISOString()}.`,
    metadata: { payloadHash, requiredApprovals: proposal.requiredApprovals },
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.response.submitted',
    entityType: 'security_response_proposal',
    entityId: proposal.id,
    metadata: {
      reference: proposal.reference,
      action: proposal.action,
      payloadHash,
      requiredApprovals: proposal.requiredApprovals,
      expiresAt: expiresAt.toISOString(),
    },
  });

  return { ok: true, expiresAt };
}

/* ------------------------------------------------------------------ approving */

export type DecideProposalInput = {
  actor: Actor;
  proposalId: string;
  decision: SecurityResponseDecision;
  reason: string;
  now?: Date;
};

/**
 * Records one decision. Separation of duties is enforced here rather than in
 * the interface, because the interface is not the authority:
 *
 * - the approver needs `platform.security.approve`;
 * - the requester cannot approve their own proposal;
 * - one person contributes one decision, and a second approval must come from
 *   somebody else;
 * - a rejection is final;
 * - the decision is bound to the payload hash the approver was shown.
 */
export async function decideResponseProposal(
  db: AppDatabase,
  input: DecideProposalInput,
): Promise<ResponseOutcome<{ status: SecurityResponseStatus; approvals: number }>> {
  assertSecurityApprove(input.actor);

  const reason = input.reason.trim();
  if (reason.length < RESPONSE_POLICY.minDecisionReasonLength) {
    return {
      ok: false,
      code: 'invalid',
      message: `A decision needs a reason of at least ${RESPONSE_POLICY.minDecisionReasonLength} characters.`,
    };
  }
  if (reason.length > 2000) {
    return { ok: false, code: 'invalid', message: 'That reason is too long (2,000 maximum).' };
  }

  const proposal = await loadProposal(db, input.proposalId);
  if (!proposal) return { ok: false, code: 'not_found', message: 'That proposal does not exist.' };

  if (proposal.requestedByUserId === input.actor.userId) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'You cannot decide on a response you requested. Ask another approver.',
    };
  }

  const now = input.now ?? new Date();

  if (proposal.status === 'submitted' && proposal.expiresAt && proposal.expiresAt <= now) {
    return {
      ok: false,
      code: 'expired',
      message: 'This proposal has passed its approval window. Submit a fresh one.',
    };
  }

  if (proposal.status !== 'submitted') {
    return {
      ok: false,
      code: 'conflict',
      message: `This proposal is ${proposal.status.replace('_', ' ')}, so it cannot be decided now.`,
    };
  }

  if (!payloadHashMatches(proposal)) {
    return {
      ok: false,
      code: 'conflict',
      message: 'This proposal no longer matches the payload it was submitted with.',
    };
  }

  const [existing] = await db
    .select({ id: securityResponseApprovals.id })
    .from(securityResponseApprovals)
    .where(
      and(
        eq(securityResponseApprovals.proposalId, proposal.id),
        eq(securityResponseApprovals.approverUserId, input.actor.userId),
      ),
    )
    .limit(1);

  if (existing) {
    return {
      ok: false,
      code: 'conflict',
      message: 'You have already recorded a decision on this proposal.',
    };
  }

  const decided = await db.transaction(async (tx) => {
    await tx.insert(securityResponseApprovals).values({
      proposalId: proposal.id,
      approverUserId: input.actor.userId,
      decision: input.decision,
      reason,
      payloadHash: proposal.payloadHash,
      decidedAt: now,
    });

    if (input.decision === 'rejected') {
      await tx
        .update(securityResponseProposals)
        .set({
          status: 'rejected',
          decidedAt: now,
          rejectionReason: reason,
          updatedAt: now,
        })
        .where(
          and(
            eq(securityResponseProposals.id, proposal.id),
            eq(securityResponseProposals.status, 'submitted'),
          ),
        );
      return { status: 'rejected' as SecurityResponseStatus, approvals: 0 };
    }

    // Only approvals bound to the current payload count. A decision recorded
    // against a different hash can never contribute to the threshold.
    const [tally] = await tx
      .select({ total: count() })
      .from(securityResponseApprovals)
      .where(
        and(
          eq(securityResponseApprovals.proposalId, proposal.id),
          eq(securityResponseApprovals.decision, 'approved'),
          eq(securityResponseApprovals.payloadHash, proposal.payloadHash),
        ),
      );

    const approvals = Number(tally?.total ?? 0);
    if (approvals >= proposal.requiredApprovals) {
      await tx
        .update(securityResponseProposals)
        .set({ status: 'approved', decidedAt: now, updatedAt: now })
        .where(
          and(
            eq(securityResponseProposals.id, proposal.id),
            eq(securityResponseProposals.status, 'submitted'),
          ),
        );
      return { status: 'approved' as SecurityResponseStatus, approvals };
    }

    return { status: 'submitted' as SecurityResponseStatus, approvals };
  });

  await appendResponseActivity(db, {
    proposalId: proposal.id,
    kind: input.decision === 'rejected' ? 'rejected' : 'approved',
    actorUserId: input.actor.userId,
    note: reason,
    metadata: { payloadHash: proposal.payloadHash, approvals: decided.approvals },
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action:
      input.decision === 'rejected' ? 'security.response.rejected' : 'security.response.approved',
    entityType: 'security_response_proposal',
    entityId: proposal.id,
    metadata: {
      reference: proposal.reference,
      action: proposal.action,
      payloadHash: proposal.payloadHash,
      approvals: decided.approvals,
      requiredApprovals: proposal.requiredApprovals,
      resultingStatus: decided.status,
    },
  });

  return { ok: true, status: decided.status, approvals: decided.approvals };
}

/* ------------------------------------------------------------------ expiring */

/** Moves a submitted or approved proposal past its window to `expired`. */
export async function expireResponseProposal(
  db: AppDatabase,
  input: { proposalId: string; now?: Date; actor?: Actor | null },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const updated = await db
    .update(securityResponseProposals)
    .set({ status: 'expired', updatedAt: now })
    .where(
      and(
        eq(securityResponseProposals.id, input.proposalId),
        inArray(securityResponseProposals.status, ['submitted', 'approved']),
        isNotNull(securityResponseProposals.expiresAt),
        lt(securityResponseProposals.expiresAt, now),
      ),
    )
    .returning({
      id: securityResponseProposals.id,
      reference: securityResponseProposals.reference,
    });

  if (updated.length === 0) return false;

  await appendResponseActivity(db, {
    proposalId: input.proposalId,
    kind: 'expired',
    actorUserId: input.actor?.userId ?? null,
    note: 'The approval window closed before this proposal was executed.',
    now,
  });

  await recordAuditEvent(db, {
    actorType: input.actor ? 'user' : 'system',
    actorUserId: input.actor?.userId ?? null,
    action: 'security.response.expired',
    entityType: 'security_response_proposal',
    entityId: input.proposalId,
    metadata: { reference: updated[0]?.reference ?? null },
  });

  return true;
}

/* -------------------------------------------------------------------- loading */

export type ProposalRow = typeof securityResponseProposals.$inferSelect;

export async function loadProposal(
  db: AppDatabase,
  proposalId: string,
): Promise<ProposalRow | null> {
  const [row] = await db
    .select()
    .from(securityResponseProposals)
    .where(eq(securityResponseProposals.id, proposalId))
    .limit(1);
  return row ?? null;
}

export async function listProposalApprovals(db: AppDatabase, proposalId: string) {
  return db
    .select()
    .from(securityResponseApprovals)
    .where(eq(securityResponseApprovals.proposalId, proposalId))
    .orderBy(asc(securityResponseApprovals.decidedAt));
}

export async function listProposalActivity(db: AppDatabase, proposalId: string) {
  return db
    .select()
    .from(securityResponseActivity)
    .where(eq(securityResponseActivity.proposalId, proposalId))
    .orderBy(asc(securityResponseActivity.createdAt));
}

/* ---------------------------------------------------------------- transitions */

/**
 * The transition matrix, exported so tests and the interface describe the same
 * rules. `executing` only ever follows `approved`, and only the execution
 * service performs it.
 */
export const RESPONSE_TRANSITIONS: Readonly<
  Record<SecurityResponseStatus, readonly SecurityResponseStatus[]>
> = {
  draft: ['submitted'],
  submitted: ['approved', 'rejected', 'expired'],
  approved: ['executing', 'expired'],
  rejected: [],
  expired: [],
  executing: ['completed', 'failed'],
  completed: ['reversed'],
  failed: [],
  reversed: [],
};

export function canTransitionResponse(
  from: SecurityResponseStatus,
  to: SecurityResponseStatus,
): boolean {
  return RESPONSE_TRANSITIONS[from].includes(to);
}

/** Permissions the executor must hold for an action, for screens and checks. */
export function executorPermissionsFor(
  definition: ResponseActionDefinition,
): readonly Permission[] {
  return definition.executorPermissions;
}

export function holdsEveryPermission(actor: Actor, permissions: readonly Permission[]): boolean {
  return permissions.every((permission) => canPlatform(actor.platformRole, permission));
}

/** Batched, bounded read for the maintenance sweep. */
export async function listDueExpiries(db: AppDatabase, input: { now: Date; limit: number }) {
  return db
    .select({ id: securityResponseProposals.id })
    .from(securityResponseProposals)
    .where(
      and(
        inArray(securityResponseProposals.status, ['submitted', 'approved']),
        isNotNull(securityResponseProposals.expiresAt),
        lt(securityResponseProposals.expiresAt, input.now),
      ),
    )
    .orderBy(asc(securityResponseProposals.expiresAt))
    .limit(input.limit);
}

/** Status counts for the queue header, in one query. */
export async function responseCounts(db: AppDatabase) {
  const rows = await db
    .select({ status: securityResponseProposals.status, total: count() })
    .from(securityResponseProposals)
    .groupBy(securityResponseProposals.status);

  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = Number(row.total);
  return counts;
}

export async function listProposals(
  db: AppDatabase,
  input: { status?: SecurityResponseStatus | null; limit?: number } = {},
) {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const query = db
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
      requestedByUserId: securityResponseProposals.requestedByUserId,
      createdAt: securityResponseProposals.createdAt,
    })
    .from(securityResponseProposals)
    .orderBy(desc(securityResponseProposals.createdAt))
    .limit(limit);

  if (input.status) {
    return query.where(eq(securityResponseProposals.status, input.status));
  }
  return query;
}
