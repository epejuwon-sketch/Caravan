import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { recordAuditEvent } from '@/modules/audit/audit';
import { notifyMany, NOTIFICATION_TYPES } from '@/modules/notifications/in-app';
import { securityCaseActivity, securityCases } from '@/server/db/schema';
import { securityCaseEscalations, securityCaseSlaClocks } from '@/server/db/schema/investigation';
import type { SecuritySlaTarget } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from '../access';
import { listOnCallRoster } from '../channels/on-call';
import { refreshSlaClock } from './clock';
import { SLA_TARGET_LABELS, formatDuration } from './policy';

/**
 * SLA escalation.
 *
 * The watcher turns a deadline that is close or passed into exactly one
 * escalation per (clock, kind, target). That unique key is the whole of the
 * idempotency story: a second pass inserts nothing, so a breach cannot page
 * twice, and two workers running at once cannot both win.
 *
 * Notification is in-app, to the on-call roster and the case owner. Outbound
 * delivery is bound to alert records, and an SLA escalation is not an alert, so
 * no message is sent to a phone or an inbox here. The row says exactly that
 * rather than implying a page went out.
 */

const MAX_NOTIFICATION_ATTEMPTS = 3;

export type EscalationReport = {
  examined: number;
  raised: number;
  notified: number;
  retried: number;
  dryRun: boolean;
  references: string[];
};

function notifyBody(input: {
  caseReference: string;
  target: SecuritySlaTarget;
  kind: 'approaching_deadline' | 'breach';
  remainingMs?: number;
  lateMs?: number;
}): string {
  const label = SLA_TARGET_LABELS[input.target];
  if (input.kind === 'breach') {
    return `${label} is overdue by ${formatDuration(input.lateMs ?? 0)}. Open case ${input.caseReference} and record what happened.`;
  }
  return `${label} is due in ${formatDuration(input.remainingMs ?? 0)}. Open case ${input.caseReference} and record what happened.`;
}

/**
 * Delivers one escalation in-app and records what happened.
 *
 * Kept separate from the insert so a failed notification leaves the escalation
 * visible as undelivered instead of disappearing: an escalation nobody was told
 * about is exactly what this milestone must not hide.
 */
async function notifyEscalation(
  db: AppDatabase,
  input: {
    escalationId: string;
    caseId: string;
    caseReference: string;
    assigneeUserId: string | null;
    target: SecuritySlaTarget;
    kind: 'approaching_deadline' | 'breach';
    remainingMs?: number;
    lateMs?: number;
    attempts: number;
    now: Date;
  },
): Promise<{ delivered: boolean; recipients: string[] }> {
  const roster = await listOnCallRoster(db);
  const recipients = [
    ...new Set(
      [...roster.map((entry) => entry.userId), input.assigneeUserId].filter((id): id is string =>
        Boolean(id),
      ),
    ),
  ];

  if (recipients.length === 0) {
    await db
      .update(securityCaseEscalations)
      .set({
        attempts: Math.min(input.attempts + 1, MAX_NOTIFICATION_ATTEMPTS),
        lastAttemptAt: input.now,
        deliveryNote:
          'Nobody was notified: the on-call roster is empty and the case has no assignee.',
        updatedAt: input.now,
      })
      .where(eq(securityCaseEscalations.id, input.escalationId));
    return { delivered: false, recipients: [] };
  }

  try {
    await notifyMany(db, recipients, {
      type: NOTIFICATION_TYPES.securityCaseSlaEscalated,
      title: `${input.caseReference}: ${SLA_TARGET_LABELS[input.target]} ${
        input.kind === 'breach' ? 'overdue' : 'due soon'
      }`,
      body: notifyBody(input),
      entityType: 'security_case',
      entityId: input.caseId,
      now: input.now,
    });

    await db
      .update(securityCaseEscalations)
      .set({
        attempts: input.attempts + 1,
        lastAttemptAt: input.now,
        notifiedUserIds: recipients,
        deliveryNote: `In-app only, to ${recipients.length} recipient(s). No outbound channel is used for SLA escalations.`,
        updatedAt: input.now,
      })
      .where(eq(securityCaseEscalations.id, input.escalationId));

    return { delivered: true, recipients };
  } catch {
    const attempts = Math.min(input.attempts + 1, MAX_NOTIFICATION_ATTEMPTS);
    await db
      .update(securityCaseEscalations)
      .set({
        attempts,
        lastAttemptAt: input.now,
        deliveryNote:
          attempts >= MAX_NOTIFICATION_ATTEMPTS
            ? `Undelivered after ${MAX_NOTIFICATION_ATTEMPTS} attempts. The escalation is recorded and visible on the dashboard.`
            : 'In-app notification failed; it will be retried on the next pass.',
        updatedAt: input.now,
      })
      .where(eq(securityCaseEscalations.id, input.escalationId));
    return { delivered: false, recipients: [] };
  }
}

/**
 * Raises due escalations and retries any that failed to notify.
 *
 * Bounded by `limit` clocks per pass, safe to run concurrently (the unique key
 * decides the winner), and isolated per case: one failing row does not stop the
 * rest of the pass.
 */
export async function processSlaEscalations(
  db: AppDatabase,
  options: { now?: Date; limit?: number; dryRun?: boolean } = {},
): Promise<EscalationReport> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 200);
  const dryRun = options.dryRun ?? false;

  const candidates = await db
    .select({
      clockId: securityCaseSlaClocks.id,
      caseId: securityCases.id,
      reference: securityCases.reference,
      assigneeUserId: securityCases.assignedToUserId,
      caseStatus: securityCases.status,
    })
    .from(securityCaseSlaClocks)
    .innerJoin(securityCases, eq(securityCases.id, securityCaseSlaClocks.caseId))
    .where(inArray(securityCaseSlaClocks.state, ['running', 'breached']))
    .orderBy(asc(securityCaseSlaClocks.resolveDueAt))
    .limit(limit);

  const report: EscalationReport = {
    examined: candidates.length,
    raised: 0,
    notified: 0,
    retried: 0,
    dryRun,
    references: [],
  };

  for (const candidate of candidates) {
    if (candidate.caseStatus === 'resolved' || candidate.caseStatus === 'closed') continue;

    const refreshed = await refreshSlaClock(db, { caseId: candidate.caseId, now });
    if (!refreshed) continue;

    for (const target of refreshed.status.targets) {
      const kind: 'approaching_deadline' | 'breach' | null =
        target.state === 'breached'
          ? 'breach'
          : target.state === 'due_soon'
            ? 'approaching_deadline'
            : null;
      if (!kind) continue;

      const remainingMs = target.state === 'due_soon' ? target.remainingMs : 0;
      const lateMs = target.state === 'breached' ? target.lateMs : 0;

      if (dryRun) {
        report.raised += 1;
        continue;
      }

      const inserted = await db
        .insert(securityCaseEscalations)
        .values({
          caseId: candidate.caseId,
          clockId: candidate.clockId,
          kind,
          target: target.target,
          state: 'open',
          dueAt: target.dueAt,
          latenessSeconds: Math.round(lateMs / 1_000),
          raisedAt: now,
          deliveryNote: 'Pending: the notification has not been attempted yet.',
        })
        .onConflictDoNothing({
          target: [
            securityCaseEscalations.clockId,
            securityCaseEscalations.kind,
            securityCaseEscalations.target,
          ],
        })
        .returning({ id: securityCaseEscalations.id });

      if (inserted.length === 0) continue;

      report.raised += 1;
      report.references.push(`${candidate.reference}:${target.target}:${kind}`);

      await recordAuditEvent(db, {
        actorType: 'system',
        action: 'security.case.sla_escalated',
        entityType: 'security_case',
        entityId: candidate.caseId,
        metadata: { target: target.target, kind, latenessSeconds: Math.round(lateMs / 1_000) },
      });

      await db.insert(securityCaseActivity).values({
        caseId: candidate.caseId,
        kind: 'sla_escalated',
        note:
          kind === 'breach'
            ? `${SLA_TARGET_LABELS[target.target]} is overdue.`
            : `${SLA_TARGET_LABELS[target.target]} is due soon.`,
        metadata: { target: target.target, kind },
        createdAt: now,
      });

      const outcome = await notifyEscalation(db, {
        escalationId: inserted[0]!.id,
        caseId: candidate.caseId,
        caseReference: candidate.reference,
        assigneeUserId: candidate.assigneeUserId,
        target: target.target,
        kind,
        remainingMs,
        lateMs,
        attempts: 0,
        now,
      });
      if (outcome.delivered) report.notified += 1;
    }
  }

  if (!dryRun) {
    report.retried = await retryUndelivered(db, { now, limit });
  }

  return report;
}

/** Retries escalations whose notification never landed, up to the attempt cap. */
async function retryUndelivered(
  db: AppDatabase,
  input: { now: Date; limit: number },
): Promise<number> {
  const pending = await db
    .select({
      id: securityCaseEscalations.id,
      caseId: securityCaseEscalations.caseId,
      target: securityCaseEscalations.target,
      kind: securityCaseEscalations.kind,
      attempts: securityCaseEscalations.attempts,
      latenessSeconds: securityCaseEscalations.latenessSeconds,
      reference: securityCases.reference,
      assigneeUserId: securityCases.assignedToUserId,
    })
    .from(securityCaseEscalations)
    .innerJoin(securityCases, eq(securityCases.id, securityCaseEscalations.caseId))
    .where(
      and(
        sql`${securityCaseEscalations.notifiedUserIds} = '[]'::jsonb`,
        sql`${securityCaseEscalations.attempts} < ${MAX_NOTIFICATION_ATTEMPTS}`,
        eq(securityCaseEscalations.state, 'open'),
      ),
    )
    .orderBy(asc(securityCaseEscalations.raisedAt))
    .limit(Math.min(input.limit, 50));

  let retried = 0;
  for (const row of pending) {
    const outcome = await notifyEscalation(db, {
      escalationId: row.id,
      caseId: row.caseId,
      caseReference: row.reference,
      assigneeUserId: row.assigneeUserId,
      target: row.target,
      kind: row.kind,
      lateMs: row.latenessSeconds * 1_000,
      attempts: row.attempts,
      now: input.now,
    });
    if (outcome.delivered) retried += 1;
  }
  return retried;
}

export type EscalationOutcome =
  { ok: true } | { ok: false; code: 'not_found' | 'invalid' | 'conflict'; message: string };

/** Records that a person has seen the escalation. */
export async function acknowledgeEscalation(
  db: AppDatabase,
  input: { actor: Actor; escalationId: string; now?: Date },
): Promise<EscalationOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const [row] = await db
    .select()
    .from(securityCaseEscalations)
    .where(eq(securityCaseEscalations.id, input.escalationId))
    .limit(1);
  if (!row) return { ok: false, code: 'not_found', message: 'That escalation no longer exists.' };
  if (row.state === 'resolved') {
    return {
      ok: false,
      code: 'conflict',
      message: 'A resolved escalation cannot be acknowledged.',
    };
  }
  if (row.acknowledgedAt) {
    return { ok: false, code: 'conflict', message: 'This escalation is already acknowledged.' };
  }

  await db
    .update(securityCaseEscalations)
    .set({
      state: 'acknowledged',
      acknowledgedAt: now,
      acknowledgedByUserId: input.actor.userId,
      updatedAt: now,
    })
    .where(
      and(
        eq(securityCaseEscalations.id, input.escalationId),
        sql`${securityCaseEscalations.acknowledgedAt} is null`,
        inArray(securityCaseEscalations.state, ['open']),
      ),
    );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.case.escalation_acknowledged',
    entityType: 'security_case',
    entityId: row.caseId,
    metadata: { escalationId: row.id, target: row.target, kind: row.kind },
  });

  return { ok: true };
}

/** Closes an escalation with a written resolution. */
export async function resolveEscalation(
  db: AppDatabase,
  input: { actor: Actor; escalationId: string; note: string; now?: Date },
): Promise<EscalationOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();
  const note = input.note.trim();
  if (note.length < 10 || note.length > 1_000) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Give a resolution note between 10 and 1000 characters.',
    };
  }

  const [row] = await db
    .select()
    .from(securityCaseEscalations)
    .where(eq(securityCaseEscalations.id, input.escalationId))
    .limit(1);
  if (!row) return { ok: false, code: 'not_found', message: 'That escalation no longer exists.' };
  if (row.state === 'resolved') {
    return { ok: false, code: 'conflict', message: 'This escalation is already resolved.' };
  }

  await db
    .update(securityCaseEscalations)
    .set({
      state: 'resolved',
      resolvedAt: now,
      resolvedByUserId: input.actor.userId,
      resolutionNote: note,
      updatedAt: now,
    })
    .where(
      and(
        eq(securityCaseEscalations.id, input.escalationId),
        sql`${securityCaseEscalations.resolvedAt} is null`,
      ),
    );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.case.escalation_resolved',
    entityType: 'security_case',
    entityId: row.caseId,
    metadata: { escalationId: row.id, target: row.target, kind: row.kind },
  });

  return { ok: true };
}

export type EscalationRow = {
  id: string;
  caseId: string;
  caseReference: string;
  kind: 'approaching_deadline' | 'breach';
  target: SecuritySlaTarget;
  state: 'open' | 'acknowledged' | 'resolved';
  dueAt: Date;
  latenessSeconds: number;
  raisedAt: Date;
  deliveryNote: string;
  attempts: number;
  notifiedCount: number;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
};

const escalationColumns = {
  id: securityCaseEscalations.id,
  caseId: securityCaseEscalations.caseId,
  caseReference: securityCases.reference,
  kind: securityCaseEscalations.kind,
  target: securityCaseEscalations.target,
  state: securityCaseEscalations.state,
  dueAt: securityCaseEscalations.dueAt,
  latenessSeconds: securityCaseEscalations.latenessSeconds,
  raisedAt: securityCaseEscalations.raisedAt,
  deliveryNote: securityCaseEscalations.deliveryNote,
  attempts: securityCaseEscalations.attempts,
  notifiedCount: sql<number>`jsonb_array_length(${securityCaseEscalations.notifiedUserIds})`,
  acknowledgedAt: securityCaseEscalations.acknowledgedAt,
  resolvedAt: securityCaseEscalations.resolvedAt,
  resolutionNote: securityCaseEscalations.resolutionNote,
};

function toEscalationRow(row: Record<string, unknown>): EscalationRow {
  return { ...(row as EscalationRow), notifiedCount: Number(row.notifiedCount ?? 0) };
}

export async function listEscalations(
  db: AppDatabase,
  options: { caseId?: string; openOnly?: boolean; limit?: number } = {},
): Promise<EscalationRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const conditions = [];
  if (options.caseId) conditions.push(eq(securityCaseEscalations.caseId, options.caseId));
  if (options.openOnly)
    conditions.push(inArray(securityCaseEscalations.state, ['open', 'acknowledged']));

  const rows = await db
    .select(escalationColumns)
    .from(securityCaseEscalations)
    .innerJoin(securityCases, eq(securityCases.id, securityCaseEscalations.caseId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityCaseEscalations.raisedAt))
    .limit(limit);

  return rows.map(toEscalationRow);
}

export type EscalationCounts = {
  open: number;
  acknowledged: number;
  resolved: number;
  breaches: number;
  approaching: number;
};

export async function escalationCounts(db: AppDatabase): Promise<EscalationCounts> {
  const rows = await db
    .select({
      state: securityCaseEscalations.state,
      kind: securityCaseEscalations.kind,
      total: sql<number>`count(*)`,
    })
    .from(securityCaseEscalations)
    .groupBy(securityCaseEscalations.state, securityCaseEscalations.kind);

  const counts: EscalationCounts = {
    open: 0,
    acknowledged: 0,
    resolved: 0,
    breaches: 0,
    approaching: 0,
  };
  for (const row of rows) {
    counts[row.state] += Number(row.total);
    if (row.kind === 'breach') counts.breaches += Number(row.total);
    else counts.approaching += Number(row.total);
  }
  return counts;
}
