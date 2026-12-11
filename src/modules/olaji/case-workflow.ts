import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  riskFindings,
  securityCaseActivity,
  securityCaseSlaClocks,
  securityCases,
  users,
} from '@/server/db/schema';
import type {
  RiskLevel,
  RiskReviewStatus,
  SecurityCaseActivityKind,
  SecurityCaseStatus,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { canPlatform, type Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';
import { linkAlertsToCase } from './alert-workflow';
import { refreshSlaClock, restartSlaClock } from './sla/clock';

/**
 * Investigation workflow.
 *
 * A case is worked, not just opened. This module owns the only paths that move
 * a case: assignment, triage, severity, findings, notes, resolution, closure and
 * reopening. Every path writes one activity row and one audit event naming the
 * actor, the time, the previous state, the new state and the reason, so the
 * timeline and the audit trail agree and neither can be edited from the UI.
 *
 * Nothing here changes a subject's access. Closing a case records a decision;
 * acting on it remains an identity-module operation with its own guard.
 */

/** Allowed moves. Anything absent is refused, including a no-op move. */
export const CASE_TRANSITIONS: Readonly<Record<SecurityCaseStatus, readonly SecurityCaseStatus[]>> =
  {
    open: ['triaged', 'investigating', 'closed'],
    triaged: ['investigating', 'closed'],
    investigating: ['resolved', 'closed'],
    resolved: ['closed', 'investigating'],
    closed: ['investigating'],
  };

export function canTransition(from: SecurityCaseStatus, to: SecurityCaseStatus): boolean {
  return CASE_TRANSITIONS[from].includes(to);
}

/** Statuses that end a case and therefore need a written resolution. */
const CLOSING: readonly SecurityCaseStatus[] = ['resolved', 'closed'];

const SEVERITY_ORDER: Record<RiskLevel, number> = {
  informational: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export type CaseOutcome =
  | { ok: true; status: SecurityCaseStatus }
  | { ok: false; code: 'not_found' | 'invalid' | 'conflict'; message: string };

const noteSchema = z.string().trim().min(10).max(4000);

/**
 * Appends one timeline row. Callers pass a transaction so the state change and
 * its record commit together; a state change with no timeline entry would be
 * exactly the kind of gap an investigation must not have.
 */
async function appendActivity(
  tx: Pick<AppDatabase, 'insert'>,
  input: {
    caseId: string;
    kind: SecurityCaseActivityKind;
    actorUserId: string;
    fromStatus?: SecurityCaseStatus | null;
    toStatus?: SecurityCaseStatus | null;
    note?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(securityCaseActivity).values({
    caseId: input.caseId,
    kind: input.kind,
    actorUserId: input.actorUserId,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    note: input.note ?? null,
    metadata: input.metadata ?? {},
  });
}

type CaseRow = {
  id: string;
  reference: string;
  status: SecurityCaseStatus;
  severity: RiskLevel;
  assignedToUserId: string | null;
};

async function loadCase(db: AppDatabase, caseId: string): Promise<CaseRow | null> {
  const [row] = await db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      status: securityCases.status,
      severity: securityCases.severity,
      assignedToUserId: securityCases.assignedToUserId,
    })
    .from(securityCases)
    .where(eq(securityCases.id, caseId))
    .limit(1);
  return row ?? null;
}

/* --------------------------------------------------------------- assignment */

export async function assignCase(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; assigneeUserId: string | null; note: string; now?: Date },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsedNote = noteSchema.safeParse(input.note);
  if (!parsedNote.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Explain the assignment in at least 10 characters.',
    };
  }

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };

  // An assignee who cannot read the case would be handed work they cannot open.
  if (input.assigneeUserId) {
    const [assignee] = await db
      .select({ id: users.id, platformRole: users.platformRole, status: users.status })
      .from(users)
      .where(eq(users.id, input.assigneeUserId))
      .limit(1);
    if (!assignee || assignee.status !== 'active') {
      return { ok: false, code: 'invalid', message: 'That person is not an active user.' };
    }
    if (!canPlatform(assignee.platformRole, 'platform.security.read')) {
      return {
        ok: false,
        code: 'invalid',
        message: 'That person does not have access to security records.',
      };
    }
  }

  if (existing.assignedToUserId === input.assigneeUserId) {
    return { ok: false, code: 'conflict', message: 'That is already the assignee.' };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityCases)
      .set({
        assignedToUserId: input.assigneeUserId,
        assignedAt: input.assigneeUserId ? now : null,
        updatedAt: now,
      })
      .where(eq(securityCases.id, input.caseId));

    await appendActivity(tx, {
      caseId: input.caseId,
      kind: 'assignment',
      actorUserId: input.actor.userId,
      note: parsedNote.data,
      metadata: { from: existing.assignedToUserId, to: input.assigneeUserId },
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.assigned',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: {
        reference: existing.reference,
        previousAssignee: existing.assignedToUserId,
        assignee: input.assigneeUserId,
      },
    });
  });

  // Assignment is an SLA event, so the clock records it at once rather than
  // waiting for the next maintenance pass to notice.
  await refreshSlaClock(db, { caseId: input.caseId, now });

  return { ok: true, status: existing.status };
}

/* ---------------------------------------------------------------- transition */

export async function transitionCase(
  db: AppDatabase,
  input: {
    actor: Actor;
    caseId: string;
    to: SecurityCaseStatus;
    note: string;
    now?: Date;
  },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsedNote = noteSchema.safeParse(input.note);
  if (!parsedNote.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Every status change needs a reason of at least 10 characters.',
    };
  }

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };

  if (!canTransition(existing.status, input.to)) {
    return {
      ok: false,
      code: 'conflict',
      message: `A case cannot move from ${existing.status} to ${input.to}.`,
    };
  }

  const closing = CLOSING.includes(input.to);

  await db.transaction(async (tx) => {
    await tx
      .update(securityCases)
      .set({
        status: input.to,
        closedAt: closing ? now : null,
        // Reopening keeps the earlier resolution on the timeline but clears it
        // from the case, because the case is no longer decided.
        resolution: closing ? parsedNote.data : null,
        updatedAt: now,
      })
      .where(eq(securityCases.id, input.caseId));

    await appendActivity(tx, {
      caseId: input.caseId,
      kind: closing ? 'resolution' : 'status_change',
      actorUserId: input.actor.userId,
      fromStatus: existing.status,
      toStatus: input.to,
      note: parsedNote.data,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: closing ? `security.case.${input.to}` : 'security.case.status_changed',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reference: existing.reference, from: existing.status, to: input.to },
    });

    // A reopened case starts a fresh SLA cycle. Holding it to the deadline it
    // already missed would be a deadline nobody could meet, and the previous
    // outcome is preserved in the clock's event history.
    if (CLOSING.includes(existing.status) && !closing) {
      await restartSlaClock(tx, {
        caseId: input.caseId,
        severity: existing.severity,
        now,
      });
    }
  });

  // Closing a case is the moment its clock can be judged: every required step
  // either happened or it did not. Refreshing here means the queue and the case
  // page agree the moment the decision is recorded.
  if (closing) {
    await refreshSlaClock(db, { caseId: input.caseId, now });
  }

  return { ok: true, status: input.to };
}

/* ------------------------------------------------------------------ severity */

export async function updateCaseSeverity(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; severity: RiskLevel; note: string; now?: Date },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsedNote = noteSchema.safeParse(input.note);
  if (!parsedNote.success) {
    return { ok: false, code: 'invalid', message: 'Say why the severity changed (10 characters).' };
  }

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };
  if (existing.severity === input.severity) {
    return { ok: false, code: 'conflict', message: 'That is already the severity.' };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityCases)
      .set({ severity: input.severity, updatedAt: now })
      .where(eq(securityCases.id, input.caseId));

    await appendActivity(tx, {
      caseId: input.caseId,
      kind: 'severity_change',
      actorUserId: input.actor.userId,
      note: parsedNote.data,
      metadata: { from: existing.severity, to: input.severity },
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.severity_changed',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reference: existing.reference, from: existing.severity, to: input.severity },
    });
  });

  return { ok: true, status: existing.status };
}

/* ------------------------------------------------------------------- findings */

export async function attachFindingToCase(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; findingId: string; note?: string; now?: Date },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };

  const [finding] = await db
    .select({ id: riskFindings.id, caseId: riskFindings.caseId, level: riskFindings.level })
    .from(riskFindings)
    .where(eq(riskFindings.id, input.findingId))
    .limit(1);

  if (!finding) return { ok: false, code: 'not_found', message: 'That finding does not exist.' };
  if (finding.caseId === input.caseId) {
    return { ok: false, code: 'conflict', message: 'That finding is already on this case.' };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(riskFindings)
      .set({ caseId: input.caseId, updatedAt: now })
      .where(eq(riskFindings.id, input.findingId));

    await tx
      .update(securityCases)
      .set({ severity: raiseSeverity(existing.severity, finding.level), updatedAt: now })
      .where(eq(securityCases.id, input.caseId));

    await appendActivity(tx, {
      caseId: input.caseId,
      kind: 'finding_linked',
      actorUserId: input.actor.userId,
      note: input.note?.trim() || null,
      metadata: {
        findingId: finding.id,
        level: finding.level,
        previousCase: finding.caseId,
      },
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.finding_linked',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reference: existing.reference, findingId: finding.id },
    });

    await linkAlertsToCase(tx, {
      findingIds: [finding.id],
      caseId: input.caseId,
      caseReference: existing.reference,
      actorUserId: input.actor.userId,
      now,
    });
  });

  return { ok: true, status: existing.status };
}

export async function detachFindingFromCase(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; findingId: string; note: string; now?: Date },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsedNote = noteSchema.safeParse(input.note);
  if (!parsedNote.success) {
    return { ok: false, code: 'invalid', message: 'Say why the finding is leaving the case.' };
  }

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };

  const [finding] = await db
    .select({ id: riskFindings.id, caseId: riskFindings.caseId })
    .from(riskFindings)
    .where(eq(riskFindings.id, input.findingId))
    .limit(1);

  if (!finding || finding.caseId !== input.caseId) {
    return { ok: false, code: 'conflict', message: 'That finding is not on this case.' };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(riskFindings)
      .set({ caseId: null, updatedAt: now })
      .where(eq(riskFindings.id, input.findingId));

    await appendActivity(tx, {
      caseId: input.caseId,
      kind: 'finding_unlinked',
      actorUserId: input.actor.userId,
      note: parsedNote.data,
      metadata: { findingId: finding.id },
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.finding_unlinked',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reference: existing.reference, findingId: finding.id },
    });
  });

  return { ok: true, status: existing.status };
}

/** Attaching a serious finding raises the case to it; it never lowers it. */
function raiseSeverity(current: RiskLevel, incoming: RiskLevel): RiskLevel {
  return SEVERITY_ORDER[incoming] > SEVERITY_ORDER[current] ? incoming : current;
}

/* ---------------------------------------------------------------------- notes */

export async function addCaseNote(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; body: string; now?: Date },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);

  const parsed = noteSchema.safeParse(input.body);
  if (!parsed.success) {
    return { ok: false, code: 'invalid', message: 'A note needs at least 10 characters.' };
  }

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };

  const now = input.now ?? new Date();

  await db.transaction(async (tx) => {
    await appendActivity(tx, {
      caseId: input.caseId,
      kind: 'note',
      actorUserId: input.actor.userId,
      note: parsed.data,
    });

    await tx
      .update(securityCases)
      .set({ updatedAt: now })
      .where(eq(securityCases.id, input.caseId));

    // The audit event carries the fact of the note, never its text: notes can
    // contain personal data and the audit trail is broader than this module.
    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.note_added',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reference: existing.reference, length: parsed.data.length },
    });
  });

  // A note is the first-investigation-update event, so the clock learns about
  // it now rather than at the next maintenance pass.
  await refreshSlaClock(db, { caseId: input.caseId, now });

  return { ok: true, status: existing.status };
}

/* ----------------------------------------------------------- acknowledgement */

/**
 * Records that a person has picked the case up. This is the SLA acknowledgement
 * event: a status change alone does not say anybody saw it, and a note is an
 * update rather than a claim of ownership of the next step.
 */
export async function acknowledgeCase(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; note?: string; now?: Date },
): Promise<CaseOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const existing = await loadCase(db, input.caseId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That case does not exist.' };
  if (CLOSING.includes(existing.status)) {
    return {
      ok: false,
      code: 'conflict',
      message: 'A resolved or closed case cannot be acknowledged.',
    };
  }

  const note = input.note?.trim() ? input.note.trim() : null;
  if (note && (note.length < 10 || note.length > 4000)) {
    return {
      ok: false,
      code: 'invalid',
      message: 'An acknowledgement note must be between 10 and 4000 characters.',
    };
  }

  await db.transaction(async (tx) => {
    await appendActivity(tx, {
      caseId: input.caseId,
      kind: 'acknowledged',
      actorUserId: input.actor.userId,
      note,
    });

    await tx
      .update(securityCaseSlaClocks)
      .set({ acknowledgedAt: now, lastEvaluatedAt: now, updatedAt: now })
      .where(
        and(
          eq(securityCaseSlaClocks.caseId, input.caseId),
          isNull(securityCaseSlaClocks.acknowledgedAt),
        ),
      );

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.acknowledged',
      entityType: 'security_case',
      entityId: input.caseId,
      metadata: { reference: existing.reference },
    });
  });

  return { ok: true, status: existing.status };
}

/* ---------------------------------------------------------------------- reads */

export type CaseActivityRow = {
  id: string;
  kind: SecurityCaseActivityKind;
  note: string | null;
  fromStatus: SecurityCaseStatus | null;
  toStatus: SecurityCaseStatus | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  actorUserId: string | null;
  actorEmail: string | null;
};

export type CaseDetail = {
  id: string;
  reference: string;
  title: string;
  summary: string | null;
  status: SecurityCaseStatus;
  severity: RiskLevel;
  resolution: string | null;
  openedAt: Date;
  closedAt: Date | null;
  assignedAt: Date | null;
  assignedToUserId: string | null;
  assignedToEmail: string | null;
  openedByUserId: string | null;
  activity: CaseActivityRow[];
  findings: CaseFindingRow[];
};

export type CaseFindingRow = {
  id: string;
  signalType: string;
  level: RiskLevel;
  reviewStatus: RiskReviewStatus;
  explanation: string;
  evaluatedAt: Date;
  evidenceCount: number;
};

const MAX_ACTIVITY = 200;

export async function getCase(db: AppDatabase, caseId: string): Promise<CaseDetail | null> {
  const [row] = await db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
      summary: securityCases.summary,
      status: securityCases.status,
      severity: securityCases.severity,
      resolution: securityCases.resolution,
      openedAt: securityCases.openedAt,
      closedAt: securityCases.closedAt,
      assignedAt: securityCases.assignedAt,
      assignedToUserId: securityCases.assignedToUserId,
      openedByUserId: securityCases.openedByUserId,
    })
    .from(securityCases)
    .where(eq(securityCases.id, caseId))
    .limit(1);

  if (!row) return null;

  const [activity, findings, assignee] = await Promise.all([
    db
      .select({
        id: securityCaseActivity.id,
        kind: securityCaseActivity.kind,
        note: securityCaseActivity.note,
        fromStatus: securityCaseActivity.fromStatus,
        toStatus: securityCaseActivity.toStatus,
        metadata: securityCaseActivity.metadata,
        createdAt: securityCaseActivity.createdAt,
        actorUserId: securityCaseActivity.actorUserId,
        actorEmail: users.email,
      })
      .from(securityCaseActivity)
      .leftJoin(users, eq(users.id, securityCaseActivity.actorUserId))
      .where(eq(securityCaseActivity.caseId, caseId))
      .orderBy(desc(securityCaseActivity.createdAt))
      .limit(MAX_ACTIVITY),
    db
      .select({
        id: riskFindings.id,
        signalType: riskFindings.signalType,
        level: riskFindings.level,
        reviewStatus: riskFindings.reviewStatus,
        explanation: riskFindings.explanation,
        evaluatedAt: riskFindings.evaluatedAt,
        evidenceCount: sql<number>`(
          select count(*) from risk_finding_evidence
          where risk_finding_evidence.finding_id = ${riskFindings.id}
        )`,
      })
      .from(riskFindings)
      .where(eq(riskFindings.caseId, caseId))
      .orderBy(desc(riskFindings.evaluatedAt)),
    row.assignedToUserId
      ? db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, row.assignedToUserId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  return {
    ...row,
    assignedToEmail: assignee[0]?.email ?? null,
    activity,
    findings: findings.map((finding) => ({
      ...finding,
      evidenceCount: Number(finding.evidenceCount),
    })),
  };
}

/** Unattached findings a reviewer may add to a case. */
export async function listUnattachedFindings(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<{ id: string; signalType: string; level: RiskLevel; evaluatedAt: Date }[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  return db
    .select({
      id: riskFindings.id,
      signalType: riskFindings.signalType,
      level: riskFindings.level,
      evaluatedAt: riskFindings.evaluatedAt,
    })
    .from(riskFindings)
    .where(isNull(riskFindings.caseId))
    .orderBy(desc(riskFindings.evaluatedAt))
    .limit(limit);
}

/** Active users who hold the security read permission, for the assignment list. */
export async function listSecurityStaff(db: AppDatabase): Promise<{ id: string; email: string }[]> {
  return db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.status, 'active'), inArray(users.platformRole, ['owner', 'admin'])))
    .orderBy(asc(users.email))
    .limit(50);
}

export type CaseListFilter = {
  status?: SecurityCaseStatus;
  assignedToUserId?: string;
  limit?: number;
};

/** Cases with their assignee, for the queue. */
export async function listCaseQueue(
  db: AppDatabase,
  options: CaseListFilter = {},
): Promise<
  {
    id: string;
    reference: string;
    title: string;
    status: SecurityCaseStatus;
    severity: RiskLevel;
    openedAt: Date;
    assignedToEmail: string | null;
    findingCount: number;
  }[]
> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const conditions = [];
  if (options.status) conditions.push(eq(securityCases.status, options.status));
  if (options.assignedToUserId) {
    conditions.push(eq(securityCases.assignedToUserId, options.assignedToUserId));
  }

  return db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
      status: securityCases.status,
      severity: securityCases.severity,
      openedAt: securityCases.openedAt,
      assignedToEmail: users.email,
      findingCount: db.$count(riskFindings, eq(riskFindings.caseId, securityCases.id)),
    })
    .from(securityCases)
    .leftJoin(users, eq(users.id, securityCases.assignedToUserId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityCases.openedAt))
    .limit(limit);
}

/** Cases with no assignee, counted for the queue summary. */
export async function unassignedCaseCount(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)` })
    .from(securityCases)
    .where(and(isNull(securityCases.assignedToUserId), ne(securityCases.status, 'closed')));
  return Number(row?.total ?? 0);
}
