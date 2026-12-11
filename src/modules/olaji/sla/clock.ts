import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { recordAuditEvent } from '@/modules/audit/audit';
import { securityCaseActivity, securityCases, riskFindings } from '@/server/db/schema';
import type {
  SecurityCaseEscalationRow,
  SecurityCaseSlaClockRow,
  SecurityCaseSlaEventRow,
} from '@/server/db/schema/investigation';
import {
  securityCaseEscalations,
  securityCaseSlaClocks,
  securityCaseSlaEvents,
} from '@/server/db/schema/investigation';
import type { RiskLevel, SecuritySlaTarget } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage, canReadSecurity } from '../access';
import {
  SLA_POLICY,
  computeSlaDeadlines,
  computeSlaStatus,
  slaPriorityForSeverity,
  type SlaDeadlines,
  type SlaStatus,
} from './policy';

/**
 * SLA clocks.
 *
 * One clock per case. It starts from a persisted event — the case's `opened_at` —
 * and its six deadlines are computed once from the versioned policy and stored.
 * Nothing recalculates a deadline later: a policy change applies to new clocks,
 * and a reopen starts a new cycle while the previous outcome stays in the event
 * history.
 *
 * Pausing is an explicit, authorised act with a written reason. It freezes the
 * remaining time by accumulating `pausedSeconds`; the stored due times are never
 * rewritten, so a pause can always be reconciled against a deadline.
 */

type Tx = Pick<AppDatabase, 'insert' | 'update' | 'select' | 'execute'>;

export type SlaEventRow = {
  id: string;
  kind: SecurityCaseSlaEventRow['kind'];
  target: SecuritySlaTarget | null;
  reason: string | null;
  actorUserId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

export type SlaDetail = {
  clock: SecurityCaseSlaClockRow;
  status: SlaStatus;
  deadlines: SlaDeadlines;
  events: SlaEventRow[];
  escalations: SecurityCaseEscalationRow[];
};

/** The persisted facts a clock judges, gathered in one bounded read. */
async function loadClockFacts(
  db: Pick<AppDatabase, 'select'>,
  caseId: string,
): Promise<{
  caseRow: {
    status: string;
    closedAt: Date | null;
    openedAt: Date;
    assignedAt: Date | null;
  } | null;
  firstUpdateAt: Date | null;
  reviewAt: Date | null;
}> {
  const [caseRow] = await db
    .select({
      status: securityCases.status,
      closedAt: securityCases.closedAt,
      openedAt: securityCases.openedAt,
      assignedAt: securityCases.assignedAt,
    })
    .from(securityCases)
    .where(eq(securityCases.id, caseId))
    .limit(1);

  const [updateRow] = await db
    .select({ first: sql<Date | null>`min(${securityCaseActivity.createdAt})` })
    .from(securityCaseActivity)
    .where(
      and(
        eq(securityCaseActivity.caseId, caseId),
        inArray(securityCaseActivity.kind, [
          'note',
          'status_change',
          'severity_change',
          'finding_linked',
          'relationship_linked',
        ]),
      ),
    );

  const [reviewRow] = await db
    .select({ first: sql<Date | null>`min(${riskFindings.reviewedAt})` })
    .from(riskFindings)
    .where(eq(riskFindings.caseId, caseId));

  return {
    caseRow: caseRow ?? null,
    firstUpdateAt: updateRow?.first ? new Date(updateRow.first) : null,
    reviewAt: reviewRow?.first ? new Date(reviewRow.first) : null,
  };
}

function deadlinesOf(clock: SecurityCaseSlaClockRow): SlaDeadlines {
  return {
    acknowledgement: clock.acknowledgeDueAt,
    assignment: clock.assignDueAt,
    first_update: clock.firstUpdateDueAt,
    review: clock.reviewDueAt,
    escalation: clock.escalateDueAt,
    resolution: clock.resolveDueAt,
  };
}

/**
 * Judges a stored clock against the case as it stands now. Pure apart from the
 * facts passed in, so the dashboard, the case page and the escalation watcher
 * cannot reach different conclusions about the same row.
 */
export function judgeClock(
  clock: SecurityCaseSlaClockRow,
  facts: {
    caseStatus: string;
    closedAt: Date | null;
    assignedAt: Date | null;
    firstUpdateAt: Date | null;
    reviewAt: Date | null;
    escalationAt: Date | null;
    now: Date;
  },
): SlaStatus {
  const closed = facts.caseStatus === 'resolved' || facts.caseStatus === 'closed';

  // Escalation only exists to cover a missed acknowledgement: a case that was
  // acknowledged in time has nothing to escalate, so that target is met by the
  // acknowledgement itself.
  const escalationMetAt = facts.escalationAt;

  return computeSlaStatus({
    priority: clock.priority,
    pausedSeconds: clock.pausedSeconds,
    paused: clock.state === 'paused',
    deadlines: deadlinesOf(clock),
    met: {
      acknowledgement: clock.acknowledgedAt,
      assignment: facts.assignedAt,
      first_update: facts.firstUpdateAt,
      review: facts.reviewAt,
      escalation: escalationMetAt,
      resolution: facts.closedAt,
    },
    caseClosed: closed,
    now: facts.now,
  });
}

export type SlaRefresh = {
  clock: SecurityCaseSlaClockRow;
  status: SlaStatus;
  changed: boolean;
};

/**
 * Re-derives the clock's timestamps and state from persisted facts and writes
 * back only what changed. Idempotent: a second call with the same facts writes
 * nothing, so the maintenance pass can run as often as it likes.
 */
export async function refreshSlaClock(
  db: AppDatabase,
  input: { caseId: string; now?: Date },
): Promise<SlaRefresh | null> {
  const now = input.now ?? new Date();
  const [clock] = await db
    .select()
    .from(securityCaseSlaClocks)
    .where(eq(securityCaseSlaClocks.caseId, input.caseId))
    .limit(1);
  if (!clock) return null;

  const facts = await loadClockFacts(db, input.caseId);
  if (!facts.caseRow) return null;

  const [escalationRow] = await db
    .select({ first: sql<Date | null>`min(${securityCaseEscalations.raisedAt})` })
    .from(securityCaseEscalations)
    .where(eq(securityCaseEscalations.clockId, clock.id));

  const escalationAt = escalationRow?.first ? new Date(escalationRow.first) : null;

  const status = judgeClock(clock, {
    caseStatus: facts.caseRow.status,
    closedAt: facts.caseRow.closedAt,
    assignedAt: facts.caseRow.assignedAt,
    firstUpdateAt: facts.firstUpdateAt,
    reviewAt: facts.reviewAt,
    escalationAt,
    now,
  });

  const nextState: SecurityCaseSlaClockRow['state'] =
    clock.state === 'paused'
      ? 'paused'
      : status.state === 'met'
        ? 'met'
        : status.state === 'breached'
          ? 'breached'
          : 'running';

  // `status.breached` also names a required step that was never recorded on a
  // closed case. A clock can be breached without any single target passing its
  // deadline, so the list — not a scan for a 'breached' target — is the source.
  const breachTarget =
    nextState === 'breached' ? (clock.breachedTarget ?? status.breached[0] ?? null) : null;
  const breachedAt = breachTarget ? (clock.breachedAt ?? now) : null;

  const changed =
    nextState !== clock.state ||
    (facts.firstUpdateAt?.getTime() ?? null) !== (clock.firstUpdateAt?.getTime() ?? null) ||
    (facts.caseRow.closedAt?.getTime() ?? null) !== (clock.resolvedAt?.getTime() ?? null) ||
    (facts.caseRow.assignedAt?.getTime() ?? null) !== (clock.assignedAt?.getTime() ?? null) ||
    (breachTarget ?? null) !== (clock.breachedTarget ?? null);

  if (changed) {
    await db
      .update(securityCaseSlaClocks)
      .set({
        state: nextState,
        firstUpdateAt: facts.firstUpdateAt,
        resolvedAt: facts.caseRow.closedAt,
        assignedAt: facts.caseRow.assignedAt,
        breachedAt,
        breachedTarget: breachTarget,
        lastEvaluatedAt: now,
        updatedAt: now,
      })
      .where(eq(securityCaseSlaClocks.id, clock.id));

    if (nextState !== clock.state && (nextState === 'met' || nextState === 'breached')) {
      await db.insert(securityCaseSlaEvents).values({
        clockId: clock.id,
        kind: nextState === 'met' ? 'met' : 'breached',
        target: nextState === 'breached' ? breachTarget : null,
        metadata: { from: clock.state, to: nextState },
        createdAt: now,
      });
    }
  }

  const [updated] = await db
    .select()
    .from(securityCaseSlaClocks)
    .where(eq(securityCaseSlaClocks.id, clock.id))
    .limit(1);

  return { clock: updated!, status, changed };
}

/** Starts a clock inside the transaction that opens the case. */
export async function startSlaClock(
  tx: Tx,
  input: { caseId: string; severity: RiskLevel; openedAt: Date; now: Date; cycle?: number },
): Promise<void> {
  const priority = slaPriorityForSeverity(input.severity);
  const deadlines = computeSlaDeadlines(priority, input.openedAt);

  const inserted = await tx
    .insert(securityCaseSlaClocks)
    .values({
      caseId: input.caseId,
      priority,
      policyVersion: SLA_POLICY.version,
      policyKey: SLA_POLICY.key,
      startedAt: input.openedAt,
      acknowledgeDueAt: deadlines.acknowledgement,
      assignDueAt: deadlines.assignment,
      firstUpdateDueAt: deadlines.first_update,
      reviewDueAt: deadlines.review,
      escalateDueAt: deadlines.escalation,
      resolveDueAt: deadlines.resolution,
      state: 'running',
      cycle: input.cycle ?? 1,
      lastEvaluatedAt: input.now,
    })
    .onConflictDoNothing({ target: securityCaseSlaClocks.caseId })
    .returning({ id: securityCaseSlaClocks.id });

  if (inserted.length === 0) return;

  await tx.insert(securityCaseSlaEvents).values({
    clockId: inserted[0]!.id,
    kind: 'started',
    metadata: {
      priority,
      policyVersion: SLA_POLICY.version,
      cycle: input.cycle ?? 1,
      startedAt: input.openedAt.toISOString(),
    },
    createdAt: input.now,
  });
}

/**
 * Starts a clock for a case that predates this milestone, from the case's own
 * `opened_at`. Backfilled clocks are marked in the event history, so nobody can
 * mistake a reconstruction for a clock that was running all along.
 */
export async function ensureSlaClock(
  db: AppDatabase,
  input: { caseId: string; now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const [caseRow] = await db
    .select({
      id: securityCases.id,
      severity: securityCases.severity,
      openedAt: securityCases.openedAt,
    })
    .from(securityCases)
    .where(eq(securityCases.id, input.caseId))
    .limit(1);
  if (!caseRow) return false;

  const [existing] = await db
    .select({ id: securityCaseSlaClocks.id })
    .from(securityCaseSlaClocks)
    .where(eq(securityCaseSlaClocks.caseId, input.caseId))
    .limit(1);
  if (existing) return false;

  await db.transaction(async (tx) => {
    await startSlaClock(tx, {
      caseId: caseRow.id,
      severity: caseRow.severity,
      openedAt: caseRow.openedAt,
      now,
    });
    const [created] = await tx
      .select({ id: securityCaseSlaClocks.id })
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseRow.id))
      .limit(1);
    if (created) {
      await tx.insert(securityCaseSlaEvents).values({
        clockId: created.id,
        kind: 'started',
        metadata: { backfilled: true, from: 'case.opened_at' },
        createdAt: now,
      });
    }
  });

  return true;
}

/**
 * Starts a new cycle after a case is reopened. The previous cycle's outcome
 * stays in the event history; the deadlines are recomputed from the moment of
 * reopening, because holding a reopened case to its original deadline would be
 * a deadline nobody could meet.
 */
export async function restartSlaClock(
  tx: Tx,
  input: { caseId: string; severity: RiskLevel; now: Date },
): Promise<void> {
  const [clock] = await tx
    .select()
    .from(securityCaseSlaClocks)
    .where(eq(securityCaseSlaClocks.caseId, input.caseId))
    .limit(1);
  if (!clock) return;

  const priority = slaPriorityForSeverity(input.severity);
  const deadlines = computeSlaDeadlines(priority, input.now);

  await tx
    .update(securityCaseSlaClocks)
    .set({
      priority,
      policyVersion: SLA_POLICY.version,
      policyKey: SLA_POLICY.key,
      startedAt: input.now,
      acknowledgeDueAt: deadlines.acknowledgement,
      assignDueAt: deadlines.assignment,
      firstUpdateDueAt: deadlines.first_update,
      reviewDueAt: deadlines.review,
      escalateDueAt: deadlines.escalation,
      resolveDueAt: deadlines.resolution,
      acknowledgedAt: null,
      firstUpdateAt: null,
      resolvedAt: null,
      state: 'running',
      pausedAt: null,
      pausedByUserId: null,
      pauseReason: null,
      pausedSeconds: 0,
      breachedAt: null,
      breachedTarget: null,
      cycle: Math.min(clock.cycle + 1, 20),
      lastEvaluatedAt: input.now,
      updatedAt: input.now,
    })
    .where(eq(securityCaseSlaClocks.id, clock.id));

  await tx.insert(securityCaseSlaEvents).values({
    clockId: clock.id,
    kind: 'restarted',
    metadata: {
      previousState: clock.state,
      previousCycle: clock.cycle,
      previousBreached: clock.breachedTarget,
    },
    createdAt: input.now,
  });
}

export type SlaOutcome =
  | { ok: true; state: SecurityCaseSlaClockRow['state'] }
  | { ok: false; code: 'not_found' | 'invalid' | 'conflict'; message: string };

const PAUSE_REASON_MIN = 10;

/** Pauses a clock. Authorised, reasoned and audited — never a silent clock stop. */
export async function pauseSlaClock(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; reason: string; now?: Date },
): Promise<SlaOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (reason.length < PAUSE_REASON_MIN || reason.length > 500) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Give a reason between 10 and 500 characters for pausing the clock.',
    };
  }

  const [clock] = await db
    .select()
    .from(securityCaseSlaClocks)
    .where(eq(securityCaseSlaClocks.caseId, input.caseId))
    .limit(1);
  if (!clock) return { ok: false, code: 'not_found', message: 'That case has no SLA clock.' };
  if (clock.state === 'paused') {
    return { ok: false, code: 'conflict', message: 'The clock is already paused.' };
  }
  if (clock.state === 'met') {
    return {
      ok: false,
      code: 'conflict',
      message: 'The clock is already met; there is nothing to pause.',
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityCaseSlaClocks)
      .set({
        state: 'paused',
        pausedAt: now,
        pausedByUserId: input.actor.userId,
        pauseReason: reason,
        lastEvaluatedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(securityCaseSlaClocks.id, clock.id),
          inArray(securityCaseSlaClocks.state, ['running', 'breached']),
        ),
      );

    await tx.insert(securityCaseSlaEvents).values({
      clockId: clock.id,
      kind: 'paused',
      actorUserId: input.actor.userId,
      reason,
      createdAt: now,
    });

    await tx.insert(securityCaseActivity).values({
      caseId: input.caseId,
      kind: 'sla_paused',
      actorUserId: input.actor.userId,
      note: reason,
      metadata: { pausedSecondsBefore: clock.pausedSeconds },
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.sla_paused',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reason, state: clock.state },
    });
  });

  return { ok: true, state: 'paused' };
}

/** Resumes a paused clock and banks the paused time. */
export async function resumeSlaClock(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; now?: Date },
): Promise<SlaOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const [clock] = await db
    .select()
    .from(securityCaseSlaClocks)
    .where(eq(securityCaseSlaClocks.caseId, input.caseId))
    .limit(1);
  if (!clock) return { ok: false, code: 'not_found', message: 'That case has no SLA clock.' };
  if (clock.state !== 'paused' || !clock.pausedAt) {
    return { ok: false, code: 'conflict', message: 'The clock is not paused.' };
  }

  const pausedSeconds = Math.max(
    0,
    clock.pausedSeconds + Math.round((now.getTime() - clock.pausedAt.getTime()) / 1_000),
  );

  await db.transaction(async (tx) => {
    await tx
      .update(securityCaseSlaClocks)
      .set({
        state: 'running',
        pausedAt: null,
        pausedByUserId: null,
        pauseReason: null,
        pausedSeconds,
        lastEvaluatedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(securityCaseSlaClocks.id, clock.id), eq(securityCaseSlaClocks.state, 'paused')),
      );

    await tx.insert(securityCaseSlaEvents).values({
      clockId: clock.id,
      kind: 'resumed',
      actorUserId: input.actor.userId,
      metadata: {
        pausedForSeconds: pausedSeconds - clock.pausedSeconds,
        pausedSecondsTotal: pausedSeconds,
      },
      createdAt: now,
    });

    await tx.insert(securityCaseActivity).values({
      caseId: input.caseId,
      kind: 'sla_resumed',
      actorUserId: input.actor.userId,
      metadata: { pausedSecondsTotal: pausedSeconds },
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.sla_resumed',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { pausedSecondsTotal: pausedSeconds },
    });
  });

  return { ok: true, state: 'running' };
}

/** The clock, its pause history and its escalations, for the case page. */
export async function getSlaDetail(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; now?: Date },
): Promise<SlaDetail | null> {
  if (!canReadSecurity(input.actor)) return null;
  const now = input.now ?? new Date();

  const refreshed = await refreshSlaClock(db, { caseId: input.caseId, now });
  if (!refreshed) return null;

  const [events, escalations] = await Promise.all([
    db
      .select({
        id: securityCaseSlaEvents.id,
        kind: securityCaseSlaEvents.kind,
        target: securityCaseSlaEvents.target,
        reason: securityCaseSlaEvents.reason,
        actorUserId: securityCaseSlaEvents.actorUserId,
        metadata: securityCaseSlaEvents.metadata,
        createdAt: securityCaseSlaEvents.createdAt,
      })
      .from(securityCaseSlaEvents)
      .where(eq(securityCaseSlaEvents.clockId, refreshed.clock.id))
      .orderBy(desc(securityCaseSlaEvents.createdAt))
      .limit(50),
    db
      .select()
      .from(securityCaseEscalations)
      .where(eq(securityCaseEscalations.clockId, refreshed.clock.id))
      .orderBy(desc(securityCaseEscalations.raisedAt))
      .limit(50),
  ]);

  return {
    clock: refreshed.clock,
    status: refreshed.status,
    deadlines: deadlinesOf(refreshed.clock),
    events,
    escalations,
  };
}

/** Every case that has no clock yet, bounded, for the backfill step. */
export async function listCasesWithoutClock(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<{ id: string }[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  return db
    .select({ id: securityCases.id })
    .from(securityCases)
    .leftJoin(securityCaseSlaClocks, eq(securityCaseSlaClocks.caseId, securityCases.id))
    .where(sql`${securityCaseSlaClocks.id} is null`)
    .orderBy(asc(securityCases.openedAt))
    .limit(limit);
}
