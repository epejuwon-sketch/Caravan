import { randomInt } from 'node:crypto';
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import { notifyMany, NOTIFICATION_TYPES } from '@/modules/notifications/in-app';
import {
  riskFindings,
  securityAlertActivity,
  securityAlerts,
  securityCases,
  users,
} from '@/server/db/schema';
import type {
  RiskLevel,
  RiskReviewStatus,
  SecurityAlertActivityKind,
  SecurityAlertPriority,
  SecurityAlertState,
  SecurityEventCategory,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { canPlatform, type Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';
import { cancelPendingDeliveries, planAlertDeliveries } from './channels/delivery';
import { levelLabel } from './labels';
import {
  MAX_DELIVERY_ATTEMPTS,
  describeEscalation,
  isEscalationDue,
  priorityLabel,
  resolveAlertRecipients,
  routeAlert,
  stepPriority,
} from './alert-routing';

/**
 * Operational alerting.
 *
 * An alert is the record that a finding was routed to named people, and this
 * module owns the only paths that move one. Everything here is additive to the
 * finding: raising an alert never reviews, resolves or acts on the finding, and
 * nothing in this file suspends, restricts or notifies the subject of an
 * investigation. In-app delivery is written here; external channels are planned
 * as delivery rows in the same transaction and sent by the delivery pipeline,
 * which reports only what a provider actually confirmed.
 */

/** Allowed moves. Anything absent is refused, including a no-op move. */
export const ALERT_TRANSITIONS: Readonly<
  Record<SecurityAlertState, readonly SecurityAlertState[]>
> = {
  pending: ['ready', 'suppressed'],
  ready: ['delivered', 'delivery_failed', 'suppressed'],
  delivery_failed: ['ready', 'suppressed'],
  delivered: ['acknowledged', 'escalated'],
  acknowledged: ['escalated', 'resolved'],
  escalated: ['acknowledged', 'resolved'],
  resolved: ['acknowledged'],
  suppressed: [],
};

export function canAlertTransition(from: SecurityAlertState, to: SecurityAlertState): boolean {
  return ALERT_TRANSITIONS[from].includes(to);
}

export type AlertOutcome =
  | { ok: true; state: SecurityAlertState }
  | { ok: false; code: 'not_found' | 'invalid' | 'conflict'; message: string };

const noteSchema = z.string().trim().min(10).max(2000);
const reasonSchema = z.string().trim().min(10).max(1000);

async function appendActivity(
  tx: Pick<AppDatabase, 'insert'>,
  input: {
    alertId: string;
    kind: SecurityAlertActivityKind;
    actorUserId?: string | null;
    note?: string | null;
    metadata?: Record<string, unknown>;
    now?: Date;
  },
): Promise<void> {
  await tx.insert(securityAlertActivity).values({
    alertId: input.alertId,
    kind: input.kind,
    actorUserId: input.actorUserId ?? null,
    note: input.note ?? null,
    metadata: input.metadata ?? {},
    createdAt: input.now ?? new Date(),
  });
}

/* ------------------------------------------------------------------ raising */

export type AlertFindingInput = {
  findingId: string;
  signalType: string;
  category: SecurityEventCategory;
  level: RiskLevel;
  severity: number;
  confidence: number;
  subjectUserId: string | null;
  caseOpen: boolean;
  /** An earlier alert for this finding was acknowledged; lowers priority. */
  acknowledged?: boolean;
};

export type RaisedAlert = { id: string; reference: string; priority: SecurityAlertPriority } | null;

const MAX_REFERENCE_ATTEMPTS = 5;

function candidateReference(): string {
  return `ALERT-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
}

/**
 * Creates the alert for a finding, inside the transaction that creates the
 * finding. The unique index on `finding_id` makes this idempotent: re-running
 * evaluation over the same window inserts nothing.
 *
 * Routing is computed here because it depends only on stored values, so the
 * alert is written `ready` rather than parked in `pending`. Maintenance still
 * promotes any `pending` row it finds, so an interrupted writer cannot strand
 * one.
 */
export async function raiseAlertForFinding(
  tx: Pick<AppDatabase, 'insert'>,
  input: AlertFindingInput & { now?: Date },
): Promise<RaisedAlert> {
  const now = input.now ?? new Date();
  const decision = routeAlert({
    level: input.level,
    confidence: input.confidence,
    caseOpen: input.caseOpen,
    acknowledged: input.acknowledged ?? false,
  });

  for (let attempt = 0; attempt < MAX_REFERENCE_ATTEMPTS; attempt += 1) {
    const reference = candidateReference();
    const inserted = await tx
      .insert(securityAlerts)
      .values({
        reference,
        findingId: input.findingId,
        signalType: input.signalType,
        category: input.category,
        level: input.level,
        severity: input.severity,
        confidence: input.confidence,
        priority: decision.priority,
        state: 'ready',
        routingPolicyKey: decision.policyKey,
        routingPolicyVersion: decision.policyVersion,
        routingExplanation: decision.explanation,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: securityAlerts.findingId })
      .returning({ id: securityAlerts.id });

    if (inserted.length === 0) return null;
    const alertId = inserted[0]!.id;

    await appendActivity(tx, {
      alertId,
      kind: 'created',
      metadata: {
        findingId: input.findingId,
        priority: decision.priority,
        policyKey: decision.policyKey,
        policyVersion: decision.policyVersion,
      },
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'system',
      action: 'security.alert.raised',
      entityType: 'security_alert',
      entityId: alertId,
      metadata: {
        reference,
        findingId: input.findingId,
        signalType: input.signalType,
        priority: decision.priority,
        level: input.level,
      },
    });

    return { id: alertId, reference, priority: decision.priority };
  }

  return null;
}

/**
 * Links the alerts of newly attached findings to a case. Called from the same
 * transaction that attaches the findings, so an alert can never point at a case
 * link the finding does not have.
 */
export async function linkAlertsToCase(
  tx: Pick<AppDatabase, 'insert' | 'select' | 'update'>,
  input: {
    findingIds: readonly string[];
    caseId: string;
    caseReference: string;
    actorUserId: string | null;
    now?: Date;
  },
): Promise<number> {
  if (input.findingIds.length === 0) return 0;
  const now = input.now ?? new Date();

  const rows = await tx
    .select({ id: securityAlerts.id })
    .from(securityAlerts)
    .where(
      and(inArray(securityAlerts.findingId, [...input.findingIds]), isNull(securityAlerts.caseId)),
    );

  if (rows.length === 0) return 0;

  await tx
    .update(securityAlerts)
    .set({ caseId: input.caseId, updatedAt: now })
    .where(
      inArray(
        securityAlerts.id,
        rows.map((row) => row.id),
      ),
    );

  await tx.insert(securityAlertActivity).values(
    rows.map((row) => ({
      alertId: row.id,
      kind: 'case_linked' as const,
      actorUserId: input.actorUserId,
      note: null,
      metadata: { caseId: input.caseId, caseReference: input.caseReference },
      createdAt: now,
    })),
  );

  return rows.length;
}

/* ----------------------------------------------------------------- delivery */

export type DeliveryOutcome =
  | { status: 'delivered'; recipients: number; outbound: number }
  | { status: 'failed'; reason: string }
  | { status: 'skipped'; reason: string };

/**
 * Delivers one alert to its in-app recipients and plans its outbound messages.
 *
 * The claim is a conditional update: only a row still in `ready` or
 * `delivery_failed`, below the attempt bound, is incremented. Two workers that
 * pick up the same alert therefore cannot both deliver it — the second update
 * matches nothing and returns `skipped`.
 *
 * A crash after the claim but before the state write leaves the alert `ready`
 * with one more attempt recorded, which the next pass retries. A crash after the
 * state write commits nothing twice, because the state is no longer claimable.
 */
export async function deliverAlert(
  db: AppDatabase,
  input: { alertId: string; now?: Date },
): Promise<DeliveryOutcome> {
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: securityAlerts.id,
        reference: securityAlerts.reference,
        state: securityAlerts.state,
        priority: securityAlerts.priority,
        level: securityAlerts.level,
        severity: securityAlerts.severity,
        confidence: securityAlerts.confidence,
        findingId: securityAlerts.findingId,
        subjectUserId: riskFindings.subjectUserId,
      })
      .from(securityAlerts)
      .innerJoin(riskFindings, eq(riskFindings.id, securityAlerts.findingId))
      .where(eq(securityAlerts.id, input.alertId))
      .limit(1);

    if (!row) return { status: 'skipped', reason: 'That alert does not exist.' } as const;

    // A row inserted by a path that did not route it is promoted here, so a
    // `pending` alert cannot sit unexamined.
    if (row.state === 'pending') {
      await tx
        .update(securityAlerts)
        .set({ state: 'ready', updatedAt: now })
        .where(and(eq(securityAlerts.id, row.id), eq(securityAlerts.state, 'pending')));
    }

    const claimed = await tx
      .update(securityAlerts)
      .set({
        deliveryAttempts: sql`${securityAlerts.deliveryAttempts} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(securityAlerts.id, row.id),
          inArray(securityAlerts.state, ['ready', 'delivery_failed']),
          lt(securityAlerts.deliveryAttempts, MAX_DELIVERY_ATTEMPTS),
        ),
      )
      .returning({ attempt: securityAlerts.deliveryAttempts });

    if (claimed.length === 0) {
      return {
        status: 'skipped',
        reason: 'Another worker holds this alert, or its retry budget is spent.',
      } as const;
    }

    const attempt = Number(claimed[0]!.attempt);
    const recipients = await resolveAlertRecipients(tx, { subjectUserId: row.subjectUserId });

    if (recipients.length === 0) {
      const reason = 'No active platform staff hold the security read permission.';
      await tx
        .update(securityAlerts)
        .set({ state: 'delivery_failed', lastDeliveryError: reason, updatedAt: now })
        .where(eq(securityAlerts.id, row.id));

      await appendActivity(tx, {
        alertId: row.id,
        kind: 'delivery_failed',
        note: reason,
        metadata: { attempt, channel: 'in_app' },
        now,
      });

      await recordAuditEvent(tx, {
        actorType: 'system',
        action: 'security.alert.delivery_failed',
        entityType: 'security_alert',
        entityId: row.id,
        metadata: { reference: row.reference, attempt, reason },
      });

      return { status: 'failed', reason } as const;
    }

    await notifyMany(
      tx,
      recipients.map((recipient) => recipient.id),
      {
        type: NOTIFICATION_TYPES.securityAlertRaised,
        title: `Security alert ${row.reference} (${priorityLabel(row.priority)})`,
        body: `${levelLabel(row.level)} · severity ${row.severity}/5 · confidence ${row.confidence}%. Open the alert for the evidence.`,
        entityType: 'security_alert',
        entityId: row.id,
        now,
      },
    );

    // Outbound rows are planned in the same transaction: an alert cannot be
    // `delivered` with no record of what it tried to send elsewhere. Channels
    // that are not verified contribute a skip reason, not a message.
    const plan = await planAlertDeliveries(tx, {
      alertId: row.id,
      priority: row.priority,
      subjectUserId: row.subjectUserId,
      generation: 1,
      now,
    });

    await tx
      .update(securityAlerts)
      .set({
        state: 'delivered',
        deliveredAt: now,
        recipientCount: recipients.length,
        lastDeliveryError: null,
        updatedAt: now,
      })
      .where(eq(securityAlerts.id, row.id));

    await appendActivity(tx, {
      alertId: row.id,
      kind: 'delivered',
      metadata: {
        attempt,
        channel: 'in_app',
        recipients: recipients.length,
        outboundChannels: plan.channels,
        outboundMessages: plan.created,
      },
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'system',
      action: 'security.alert.delivered',
      entityType: 'security_alert',
      entityId: row.id,
      metadata: {
        reference: row.reference,
        attempt,
        recipients: recipients.length,
        channel: 'in_app',
        outboundMessages: plan.created,
      },
    });

    return {
      status: 'delivered',
      recipients: recipients.length,
      outbound: plan.created,
    } as const;
  });
}

export type DeliveryBatchReport = {
  examined: number;
  delivered: number;
  failed: number;
  skipped: number;
};

const DEFAULT_DELIVERY_BATCH = 25;

/**
 * Delivers every claimable alert, bounded. One alert failing does not stop the
 * batch: its state and error are recorded and the next alert is attempted.
 */
export async function deliverReadyAlerts(
  db: AppDatabase,
  options: { limit?: number; now?: Date } = {},
): Promise<DeliveryBatchReport> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_DELIVERY_BATCH, 1), 200);

  const pending = await db
    .select({ id: securityAlerts.id })
    .from(securityAlerts)
    .where(
      and(
        inArray(securityAlerts.state, ['ready', 'delivery_failed']),
        lt(securityAlerts.deliveryAttempts, MAX_DELIVERY_ATTEMPTS),
      ),
    )
    .orderBy(asc(securityAlerts.createdAt))
    .limit(limit);

  const report: DeliveryBatchReport = {
    examined: pending.length,
    delivered: 0,
    failed: 0,
    skipped: 0,
  };

  for (const row of pending) {
    try {
      const outcome = await deliverAlert(db, { alertId: row.id, now });
      if (outcome.status === 'delivered') report.delivered += 1;
      else if (outcome.status === 'failed') report.failed += 1;
      else report.skipped += 1;
    } catch {
      // The alert keeps its state, and the next pass retries within the bound.
      report.failed += 1;
    }
  }

  return report;
}

/* ------------------------------------------------------- human operations */

type AlertRow = {
  id: string;
  reference: string;
  state: SecurityAlertState;
  priority: SecurityAlertPriority;
  assignedToUserId: string | null;
  escalationCount: number;
  caseId: string | null;
  subjectUserId: string | null;
};

async function loadAlert(db: AppDatabase, alertId: string): Promise<AlertRow | null> {
  const [row] = await db
    .select({
      id: securityAlerts.id,
      reference: securityAlerts.reference,
      state: securityAlerts.state,
      priority: securityAlerts.priority,
      assignedToUserId: securityAlerts.assignedToUserId,
      escalationCount: securityAlerts.escalationCount,
      caseId: securityAlerts.caseId,
      subjectUserId: riskFindings.subjectUserId,
    })
    .from(securityAlerts)
    .innerJoin(riskFindings, eq(riskFindings.id, securityAlerts.findingId))
    .where(eq(securityAlerts.id, alertId))
    .limit(1);
  return row ?? null;
}

async function isStaffUser(db: Pick<AppDatabase, 'select'>, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ role: users.platformRole, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return Boolean(row && row.status === 'active' && canPlatform(row.role, 'platform.security.read'));
}

export async function acknowledgeAlert(
  db: AppDatabase,
  input: {
    actor: Actor;
    alertId: string;
    note?: string;
    assigneeUserId?: string | null;
    now?: Date;
  },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (!canAlertTransition(existing.state, 'acknowledged')) {
    return {
      ok: false,
      code: 'conflict',
      message: `An alert in state ${existing.state} cannot be acknowledged.`,
    };
  }

  const note = input.note?.trim() ? noteSchema.safeParse(input.note) : null;
  if (note && !note.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'An acknowledgement note must be 10-2000 characters.',
    };
  }

  let assignee: string | null = input.assigneeUserId ?? existing.assignedToUserId;
  if (input.assigneeUserId) {
    if (!(await isStaffUser(db, input.assigneeUserId))) {
      return {
        ok: false,
        code: 'invalid',
        message: 'An alert may only be assigned to active platform security staff.',
      };
    }
    assignee = input.assigneeUserId;
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({
        state: 'acknowledged',
        acknowledgedByUserId: input.actor.userId,
        acknowledgedAt: now,
        assignedToUserId: assignee,
        updatedAt: now,
      })
      .where(and(eq(securityAlerts.id, existing.id), eq(securityAlerts.state, existing.state)));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'acknowledged',
      actorUserId: input.actor.userId,
      note: note?.success ? note.data : null,
      metadata: { from: existing.state, assignee: assignee ?? null },
      now,
    });

    // Acknowledged means somebody is looking: a pending page or SMS would only
    // wake a second person for an alert that already has an owner.
    await cancelPendingDeliveries(tx, {
      alertId: existing.id,
      reason: 'The alert was acknowledged before this message was sent.',
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.acknowledged',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, from: existing.state },
    });
  });

  return { ok: true, state: 'acknowledged' };
}

export async function assignAlert(
  db: AppDatabase,
  input: {
    actor: Actor;
    alertId: string;
    assigneeUserId: string | null;
    note: string;
    now?: Date;
  },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsed = noteSchema.safeParse(input.note);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Explain the assignment in at least 10 characters.',
    };
  }

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (existing.state === 'suppressed') {
    return { ok: false, code: 'conflict', message: 'A suppressed alert is closed to changes.' };
  }

  if (input.assigneeUserId && !(await isStaffUser(db, input.assigneeUserId))) {
    return {
      ok: false,
      code: 'invalid',
      message: 'An alert may only be assigned to active platform security staff.',
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({ assignedToUserId: input.assigneeUserId, updatedAt: now })
      .where(eq(securityAlerts.id, existing.id));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'assigned',
      actorUserId: input.actor.userId,
      note: parsed.data,
      metadata: { from: existing.assignedToUserId, to: input.assigneeUserId },
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.assigned',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, assignee: input.assigneeUserId },
    });
  });

  return { ok: true, state: existing.state };
}

export async function addAlertNote(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; note: string; now?: Date },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsed = noteSchema.safeParse(input.note);
  if (!parsed.success) {
    return { ok: false, code: 'invalid', message: 'A note must be 10-2000 characters.' };
  }

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (existing.state === 'suppressed') {
    return { ok: false, code: 'conflict', message: 'A suppressed alert is closed to changes.' };
  }

  await db.transaction(async (tx) => {
    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'note',
      actorUserId: input.actor.userId,
      note: parsed.data,
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.note_added',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference },
    });
  });

  return { ok: true, state: existing.state };
}

export async function escalateAlert(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; note: string; now?: Date },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsed = noteSchema.safeParse(input.note);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Explain the escalation in at least 10 characters.',
    };
  }

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (!canAlertTransition(existing.state, 'escalated')) {
    return {
      ok: false,
      code: 'conflict',
      message: `An alert in state ${existing.state} cannot be escalated.`,
    };
  }

  const priority = stepPriority(existing.priority, 1);

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({
        state: 'escalated',
        escalatedAt: now,
        escalationCount: sql`${securityAlerts.escalationCount} + 1`,
        priority,
        updatedAt: now,
      })
      .where(and(eq(securityAlerts.id, existing.id), eq(securityAlerts.state, existing.state)));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'escalated',
      actorUserId: input.actor.userId,
      note: parsed.data,
      metadata: {
        from: existing.state,
        fromPriority: existing.priority,
        toPriority: priority,
        reason: 'manual',
      },
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.escalated',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, from: existing.priority, to: priority },
    });

    // Generation 2 goes to the on-call roster rather than the whole staff list.
    await planAlertDeliveries(tx, {
      alertId: existing.id,
      priority,
      subjectUserId: existing.subjectUserId,
      generation: 2,
      now,
    });
  });

  await notifyAlertOwner(db, {
    alertId: existing.id,
    assigneeUserId: existing.assignedToUserId,
    excludeUserId: input.actor.userId,
    title: 'Security alert escalated',
    body: 'An alert you own was escalated by a reviewer. Open the alert for the reason.',
    now,
  });

  return { ok: true, state: 'escalated' };
}

export async function resolveAlert(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; resolution: string; now?: Date },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsed = noteSchema.safeParse(input.resolution);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Every resolution needs a written reason of at least 10 characters.',
    };
  }

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (!canAlertTransition(existing.state, 'resolved')) {
    return {
      ok: false,
      code: 'conflict',
      message: `An alert in state ${existing.state} cannot be resolved.`,
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({ state: 'resolved', resolvedAt: now, resolution: parsed.data, updatedAt: now })
      .where(and(eq(securityAlerts.id, existing.id), eq(securityAlerts.state, existing.state)));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'resolved',
      actorUserId: input.actor.userId,
      note: parsed.data,
      metadata: { from: existing.state },
      now,
    });

    await cancelPendingDeliveries(tx, {
      alertId: existing.id,
      reason: 'The alert was resolved before this message was sent.',
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.resolved',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, from: existing.state },
    });
  });

  return { ok: true, state: 'resolved' };
}

export async function suppressAlert(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; reason: string; now?: Date },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsed = reasonSchema.safeParse(input.reason);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Suppressing an alert needs a written reason of at least 10 characters.',
    };
  }

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (!canAlertTransition(existing.state, 'suppressed')) {
    return {
      ok: false,
      code: 'conflict',
      message: `An alert in state ${existing.state} cannot be suppressed. Resolve it instead.`,
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({ state: 'suppressed', suppressionReason: parsed.data, updatedAt: now })
      .where(and(eq(securityAlerts.id, existing.id), eq(securityAlerts.state, existing.state)));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'suppressed',
      actorUserId: input.actor.userId,
      note: parsed.data,
      metadata: { from: existing.state },
      now,
    });

    await cancelPendingDeliveries(tx, {
      alertId: existing.id,
      reason: 'The alert was suppressed before this message was sent.',
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.suppressed',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, from: existing.state },
    });
  });

  return { ok: true, state: 'suppressed' };
}

export async function reopenAlert(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; note: string; now?: Date },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const parsed = noteSchema.safeParse(input.note);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Explain the reopening in at least 10 characters.',
    };
  }

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (!canAlertTransition(existing.state, 'acknowledged')) {
    return {
      ok: false,
      code: 'conflict',
      message: `An alert in state ${existing.state} cannot be reopened.`,
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({
        state: 'acknowledged',
        acknowledgedByUserId: input.actor.userId,
        acknowledgedAt: now,
        resolvedAt: null,
        resolution: null,
        updatedAt: now,
      })
      .where(and(eq(securityAlerts.id, existing.id), eq(securityAlerts.state, existing.state)));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'reopened',
      actorUserId: input.actor.userId,
      note: parsed.data,
      metadata: { from: existing.state },
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.reopened',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, from: existing.state },
    });
  });

  return { ok: true, state: 'acknowledged' };
}

export async function linkAlertToCase(
  db: AppDatabase,
  input: { actor: Actor; alertId: string; caseId: string; now?: Date },
): Promise<AlertOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const existing = await loadAlert(db, input.alertId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That alert does not exist.' };
  if (existing.state === 'suppressed') {
    return { ok: false, code: 'conflict', message: 'A suppressed alert is closed to changes.' };
  }

  const [found] = await db
    .select({ id: securityCases.id, reference: securityCases.reference })
    .from(securityCases)
    .where(eq(securityCases.id, input.caseId))
    .limit(1);
  if (!found) return { ok: false, code: 'not_found', message: 'That case does not exist.' };

  await db.transaction(async (tx) => {
    await tx
      .update(securityAlerts)
      .set({ caseId: found.id, updatedAt: now })
      .where(eq(securityAlerts.id, existing.id));

    await appendActivity(tx, {
      alertId: existing.id,
      kind: 'case_linked',
      actorUserId: input.actor.userId,
      metadata: { caseId: found.id, caseReference: found.reference },
      now,
    });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.alert.case_linked',
      entityType: 'security_alert',
      entityId: existing.id,
      metadata: { reference: existing.reference, caseReference: found.reference },
    });
  });

  return { ok: true, state: existing.state };
}

/* -------------------------------------------------------------- escalation */

async function notifyAlertOwner(
  db: AppDatabase,
  input: {
    alertId: string;
    assigneeUserId: string | null;
    excludeUserId?: string;
    title: string;
    body: string;
    now: Date;
  },
): Promise<void> {
  if (!input.assigneeUserId || input.assigneeUserId === input.excludeUserId) return;
  await notifyMany(db, [input.assigneeUserId], {
    type: NOTIFICATION_TYPES.securityAlertEscalated,
    title: input.title,
    body: input.body,
    entityType: 'security_alert',
    entityId: input.alertId,
    excludeUserId: input.excludeUserId,
    now: input.now,
  });
}

export type EscalationReport = {
  examined: number;
  escalated: number;
  dryRun: boolean;
  references: string[];
};

/**
 * Escalates alerts whose window has passed. Idempotent: an alert that already
 * carries an escalation is not a candidate again, so a repeated pass changes
 * nothing. Bounded by `limit` and safe to run concurrently — the state guard on
 * the update means only one worker moves a given alert.
 */
export async function escalateDueAlerts(
  db: AppDatabase,
  options: { now?: Date; limit?: number; dryRun?: boolean } = {},
): Promise<EscalationReport> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 200);
  const dryRun = options.dryRun ?? false;

  const candidates = await db
    .select({
      id: securityAlerts.id,
      reference: securityAlerts.reference,
      state: securityAlerts.state,
      priority: securityAlerts.priority,
      escalationCount: securityAlerts.escalationCount,
      createdAt: securityAlerts.createdAt,
      deliveredAt: securityAlerts.deliveredAt,
      assignedToUserId: securityAlerts.assignedToUserId,
      subjectUserId: riskFindings.subjectUserId,
    })
    .from(securityAlerts)
    .innerJoin(riskFindings, eq(riskFindings.id, securityAlerts.findingId))
    .where(
      and(
        inArray(securityAlerts.state, ['delivered', 'acknowledged']),
        eq(securityAlerts.escalationCount, 0),
      ),
    )
    .orderBy(asc(securityAlerts.createdAt))
    .limit(limit);

  const due = candidates.filter((row) =>
    isEscalationDue({
      state: row.state,
      priority: row.priority,
      escalationCount: row.escalationCount,
      createdAt: row.createdAt,
      deliveredAt: row.deliveredAt,
      now,
    }),
  );

  const report: EscalationReport = {
    examined: candidates.length,
    escalated: 0,
    dryRun,
    references: [],
  };

  for (const row of due) {
    if (dryRun) {
      report.escalated += 1;
      report.references.push(row.reference);
      continue;
    }

    const priority = stepPriority(row.priority, 1);
    const note = describeEscalation(row.priority);

    const moved = await db.transaction(async (tx) => {
      const updated = await tx
        .update(securityAlerts)
        .set({
          state: 'escalated',
          escalatedAt: now,
          escalationCount: sql`${securityAlerts.escalationCount} + 1`,
          priority,
          updatedAt: now,
        })
        .where(
          and(
            eq(securityAlerts.id, row.id),
            inArray(securityAlerts.state, ['delivered', 'acknowledged']),
            eq(securityAlerts.escalationCount, 0),
          ),
        )
        .returning({ id: securityAlerts.id });

      if (updated.length === 0) return false;

      await appendActivity(tx, {
        alertId: row.id,
        kind: 'escalated',
        note,
        metadata: {
          from: row.state,
          fromPriority: row.priority,
          toPriority: priority,
          reason: 'escalation_window',
        },
        now,
      });

      await recordAuditEvent(tx, {
        actorType: 'system',
        action: 'security.alert.escalated',
        entityType: 'security_alert',
        entityId: row.id,
        metadata: { reference: row.reference, from: row.priority, to: priority, reason: 'window' },
      });

      await planAlertDeliveries(tx, {
        alertId: row.id,
        priority,
        subjectUserId: row.subjectUserId,
        generation: 2,
        now,
      });

      return true;
    });

    if (moved) {
      report.escalated += 1;
      report.references.push(row.reference);
      await notifyAlertOwner(db, {
        alertId: row.id,
        assigneeUserId: row.assignedToUserId,
        title: `Security alert ${row.reference} escalated`,
        body: 'Its escalation window passed with the alert unresolved. Open the alert for the history.',
        now,
      });
    }
  }

  return report;
}

/* ------------------------------------------------------------------- reads */

export type AlertListFilter = {
  state?: SecurityAlertState;
  priority?: SecurityAlertPriority;
  category?: SecurityEventCategory;
  assignedToUserId?: string;
  since?: Date;
  unacknowledgedOnly?: boolean;
  limit?: number;
};

export type AlertListRow = {
  id: string;
  reference: string;
  findingId: string;
  caseId: string | null;
  signalType: string;
  category: SecurityEventCategory;
  level: RiskLevel;
  severity: number;
  confidence: number;
  priority: SecurityAlertPriority;
  state: SecurityAlertState;
  assignedToEmail: string | null;
  recipientCount: number;
  deliveryAttempts: number;
  escalationCount: number;
  createdAt: Date;
  deliveredAt: Date | null;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
};

export async function listAlerts(
  db: AppDatabase,
  filter: AlertListFilter = {},
): Promise<AlertListRow[]> {
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const conditions = [];
  if (filter.state) conditions.push(eq(securityAlerts.state, filter.state));
  if (filter.priority) conditions.push(eq(securityAlerts.priority, filter.priority));
  if (filter.category) conditions.push(eq(securityAlerts.category, filter.category));
  if (filter.assignedToUserId) {
    conditions.push(eq(securityAlerts.assignedToUserId, filter.assignedToUserId));
  }
  if (filter.since) conditions.push(gte(securityAlerts.createdAt, filter.since));
  if (filter.unacknowledgedOnly) conditions.push(isNull(securityAlerts.acknowledgedAt));

  return db
    .select({
      id: securityAlerts.id,
      reference: securityAlerts.reference,
      findingId: securityAlerts.findingId,
      caseId: securityAlerts.caseId,
      signalType: securityAlerts.signalType,
      category: securityAlerts.category,
      level: securityAlerts.level,
      severity: securityAlerts.severity,
      confidence: securityAlerts.confidence,
      priority: securityAlerts.priority,
      state: securityAlerts.state,
      assignedToEmail: users.email,
      recipientCount: securityAlerts.recipientCount,
      deliveryAttempts: securityAlerts.deliveryAttempts,
      escalationCount: securityAlerts.escalationCount,
      createdAt: securityAlerts.createdAt,
      deliveredAt: securityAlerts.deliveredAt,
      acknowledgedAt: securityAlerts.acknowledgedAt,
      resolvedAt: securityAlerts.resolvedAt,
    })
    .from(securityAlerts)
    .leftJoin(users, eq(users.id, securityAlerts.assignedToUserId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityAlerts.createdAt))
    .limit(limit);
}

export type AlertCounts = {
  open: number;
  unacknowledged: number;
  escalated: number;
  deliveryFailed: number;
  dueForEscalation: number;
};

const OPEN_STATES: readonly SecurityAlertState[] = [
  'pending',
  'ready',
  'delivered',
  'acknowledged',
  'escalated',
  'delivery_failed',
];

export async function alertCounts(
  db: AppDatabase,
  options: { now?: Date } = {},
): Promise<AlertCounts> {
  const now = options.now ?? new Date();

  const [open, unacknowledged, escalated, failed] = await Promise.all([
    db
      .select({ total: count() })
      .from(securityAlerts)
      .where(inArray(securityAlerts.state, [...OPEN_STATES])),
    db
      .select({ total: count() })
      .from(securityAlerts)
      .where(
        and(inArray(securityAlerts.state, [...OPEN_STATES]), isNull(securityAlerts.acknowledgedAt)),
      ),
    db.select({ total: count() }).from(securityAlerts).where(eq(securityAlerts.state, 'escalated')),
    db
      .select({ total: count() })
      .from(securityAlerts)
      .where(eq(securityAlerts.state, 'delivery_failed')),
  ]);

  const candidates = await db
    .select({
      state: securityAlerts.state,
      priority: securityAlerts.priority,
      escalationCount: securityAlerts.escalationCount,
      createdAt: securityAlerts.createdAt,
      deliveredAt: securityAlerts.deliveredAt,
    })
    .from(securityAlerts)
    .where(
      and(
        inArray(securityAlerts.state, ['delivered', 'acknowledged']),
        eq(securityAlerts.escalationCount, 0),
      ),
    )
    .limit(500);

  const dueForEscalation = candidates.filter((row) =>
    isEscalationDue({
      state: row.state,
      priority: row.priority,
      escalationCount: row.escalationCount,
      createdAt: row.createdAt,
      deliveredAt: row.deliveredAt,
      now,
    }),
  ).length;

  return {
    open: Number(open[0]?.total ?? 0),
    unacknowledged: Number(unacknowledged[0]?.total ?? 0),
    escalated: Number(escalated[0]?.total ?? 0),
    deliveryFailed: Number(failed[0]?.total ?? 0),
    dueForEscalation,
  };
}

export type AlertActivityRow = {
  id: string;
  kind: SecurityAlertActivityKind;
  note: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  actorUserId: string | null;
  actorEmail: string | null;
};

export type AlertDetail = {
  id: string;
  reference: string;
  state: SecurityAlertState;
  priority: SecurityAlertPriority;
  level: RiskLevel;
  severity: number;
  confidence: number;
  signalType: string;
  category: SecurityEventCategory;
  routingPolicyKey: string;
  routingPolicyVersion: number;
  routingExplanation: string;
  recipientCount: number;
  deliveryAttempts: number;
  lastDeliveryError: string | null;
  deliveredAt: Date | null;
  acknowledgedAt: Date | null;
  acknowledgedByEmail: string | null;
  escalatedAt: Date | null;
  escalationCount: number;
  resolvedAt: Date | null;
  resolution: string | null;
  suppressionReason: string | null;
  createdAt: Date;
  assignedToUserId: string | null;
  assignedToEmail: string | null;
  finding: {
    id: string;
    signalType: string;
    level: RiskLevel;
    severity: number;
    confidence: number;
    explanation: string;
    policyKey: string;
    policyVersion: number;
    evaluatedAt: Date;
    reviewStatus: RiskReviewStatus;
    evidenceCount: number;
  };
  caseRef: { id: string; reference: string } | null;
  activity: AlertActivityRow[];
};

const MAX_ACTIVITY = 200;

export async function getAlert(db: AppDatabase, alertId: string): Promise<AlertDetail | null> {
  const [row] = await db
    .select({
      id: securityAlerts.id,
      reference: securityAlerts.reference,
      state: securityAlerts.state,
      priority: securityAlerts.priority,
      level: securityAlerts.level,
      severity: securityAlerts.severity,
      confidence: securityAlerts.confidence,
      signalType: securityAlerts.signalType,
      category: securityAlerts.category,
      routingPolicyKey: securityAlerts.routingPolicyKey,
      routingPolicyVersion: securityAlerts.routingPolicyVersion,
      routingExplanation: securityAlerts.routingExplanation,
      recipientCount: securityAlerts.recipientCount,
      deliveryAttempts: securityAlerts.deliveryAttempts,
      lastDeliveryError: securityAlerts.lastDeliveryError,
      deliveredAt: securityAlerts.deliveredAt,
      acknowledgedAt: securityAlerts.acknowledgedAt,
      escalatedAt: securityAlerts.escalatedAt,
      escalationCount: securityAlerts.escalationCount,
      resolvedAt: securityAlerts.resolvedAt,
      resolution: securityAlerts.resolution,
      suppressionReason: securityAlerts.suppressionReason,
      createdAt: securityAlerts.createdAt,
      assignedToUserId: securityAlerts.assignedToUserId,
      acknowledgedByUserId: securityAlerts.acknowledgedByUserId,
      caseId: securityAlerts.caseId,
      findingId: securityAlerts.findingId,
    })
    .from(securityAlerts)
    .where(eq(securityAlerts.id, alertId))
    .limit(1);

  if (!row) return null;

  const [finding, activity, assignee, acknowledger, caseRow] = await Promise.all([
    db
      .select({
        id: riskFindings.id,
        signalType: riskFindings.signalType,
        level: riskFindings.level,
        severity: riskFindings.severity,
        confidence: riskFindings.confidence,
        explanation: riskFindings.explanation,
        policyKey: riskFindings.policyKey,
        policyVersion: riskFindings.policyVersion,
        evaluatedAt: riskFindings.evaluatedAt,
        reviewStatus: riskFindings.reviewStatus,
        evidenceCount: sql<number>`(
          select count(*) from risk_finding_evidence
          where risk_finding_evidence.finding_id = ${riskFindings.id}
        )`,
      })
      .from(riskFindings)
      .where(eq(riskFindings.id, row.findingId))
      .limit(1),
    db
      .select({
        id: securityAlertActivity.id,
        kind: securityAlertActivity.kind,
        note: securityAlertActivity.note,
        metadata: securityAlertActivity.metadata,
        createdAt: securityAlertActivity.createdAt,
        actorUserId: securityAlertActivity.actorUserId,
        actorEmail: users.email,
      })
      .from(securityAlertActivity)
      .leftJoin(users, eq(users.id, securityAlertActivity.actorUserId))
      .where(eq(securityAlertActivity.alertId, row.id))
      .orderBy(desc(securityAlertActivity.createdAt))
      .limit(MAX_ACTIVITY),
    row.assignedToUserId
      ? db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, row.assignedToUserId))
          .limit(1)
      : Promise.resolve([]),
    row.acknowledgedByUserId
      ? db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, row.acknowledgedByUserId))
          .limit(1)
      : Promise.resolve([]),
    row.caseId
      ? db
          .select({ id: securityCases.id, reference: securityCases.reference })
          .from(securityCases)
          .where(eq(securityCases.id, row.caseId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const findingRow = finding[0];
  if (!findingRow) return null;

  return {
    id: row.id,
    reference: row.reference,
    state: row.state,
    priority: row.priority,
    level: row.level,
    severity: row.severity,
    confidence: row.confidence,
    signalType: row.signalType,
    category: row.category,
    routingPolicyKey: row.routingPolicyKey,
    routingPolicyVersion: row.routingPolicyVersion,
    routingExplanation: row.routingExplanation,
    recipientCount: row.recipientCount,
    deliveryAttempts: row.deliveryAttempts,
    lastDeliveryError: row.lastDeliveryError,
    deliveredAt: row.deliveredAt,
    acknowledgedAt: row.acknowledgedAt,
    acknowledgedByEmail: acknowledger[0]?.email ?? null,
    escalatedAt: row.escalatedAt,
    escalationCount: row.escalationCount,
    resolvedAt: row.resolvedAt,
    resolution: row.resolution,
    suppressionReason: row.suppressionReason,
    createdAt: row.createdAt,
    assignedToUserId: row.assignedToUserId,
    assignedToEmail: assignee[0]?.email ?? null,
    finding: { ...findingRow, evidenceCount: Number(findingRow.evidenceCount) },
    caseRef: caseRow[0] ?? null,
    activity,
  };
}

export type RecentAlertActivity = {
  id: string;
  alertId: string;
  reference: string;
  kind: SecurityAlertActivityKind;
  note: string | null;
  createdAt: Date;
  actorEmail: string | null;
};

/** The newest operational activity across every alert, for the dashboard. */
export async function listRecentAlertActivity(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<RecentAlertActivity[]> {
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 50);

  return db
    .select({
      id: securityAlertActivity.id,
      alertId: securityAlerts.id,
      reference: securityAlerts.reference,
      kind: securityAlertActivity.kind,
      note: securityAlertActivity.note,
      createdAt: securityAlertActivity.createdAt,
      actorEmail: users.email,
    })
    .from(securityAlertActivity)
    .innerJoin(securityAlerts, eq(securityAlerts.id, securityAlertActivity.alertId))
    .leftJoin(users, eq(users.id, securityAlertActivity.actorUserId))
    .orderBy(desc(securityAlertActivity.createdAt))
    .limit(limit);
}

/** The alert raised for a finding, if one exists. Used to link the two pages. */
export async function alertForFinding(
  db: Pick<AppDatabase, 'select'>,
  findingId: string,
): Promise<{ id: string; reference: string; state: SecurityAlertState } | null> {
  const [row] = await db
    .select({
      id: securityAlerts.id,
      reference: securityAlerts.reference,
      state: securityAlerts.state,
    })
    .from(securityAlerts)
    .where(eq(securityAlerts.findingId, findingId))
    .limit(1);
  return row ?? null;
}
