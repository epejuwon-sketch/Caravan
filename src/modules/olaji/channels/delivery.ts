import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  securityAlerts,
  securityChannels,
  securityDeliveries,
  securityDestinations,
  securityOnCallEntries,
  users,
} from '@/server/db/schema';
import type { SecurityAlertPriority } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { appBaseUrl } from '@/lib/app-url';
import { channelPlan, deferredUntil } from '../alert-routing';
import { isUsable, resolveChannel, type ChannelRow, type ResolvedChannel } from './config';
import type { NotificationChannel, OutboundMessage, SendResult } from './contract';
import { buildAlertMessage } from './messages';

/**
 * Outbound delivery.
 *
 * One row per alert, channel, generation and recipient. The row is the unit of
 * truth: a message that has no row was never attempted, and a row that says
 * `accepted` means the provider took the message, never that a person read it.
 *
 * Reliability rules, all enforced here:
 * - The claim is a conditional UPDATE, so two workers cannot both send a row.
 * - Retries are bounded and spaced by a fixed backoff table; a permanent
 *   rejection is never retried.
 * - One channel failing does not touch another channel's row.
 * - A stale `claimed` row is returned to `queued` by a later pass, so a crashed
 *   worker does not strand a message.
 */

export const DELIVERY_POLICY = {
  key: 'olaji.notification.delivery',
  version: 1,
  maxAttempts: 5,
  /** Minutes to wait before attempt 2, 3, 4 and 5. */
  backoffMinutes: [1, 5, 20, 60] as readonly number[],
  /** A claim older than this is treated as a crashed worker. */
  claimTimeoutMinutes: 5,
  /** Most recipients per channel for one alert. */
  maxRecipientsPerChannel: 10,
  /** Delivery history is kept this long, then purged by maintenance. */
  retentionDays: 180,
} as const;

export function backoffMinutesFor(attempts: number): number {
  const index = Math.min(Math.max(attempts - 1, 0), DELIVERY_POLICY.backoffMinutes.length - 1);
  return DELIVERY_POLICY.backoffMinutes[index]!;
}

export function idempotencyKey(input: {
  alertId: string;
  channel: NotificationChannel;
  generation: number;
  recipientUserId: string;
}): string {
  return `alert:${input.alertId}:${input.channel}:${input.generation}:${input.recipientUserId}`;
}

export function testIdempotencyKey(input: {
  channel: NotificationChannel;
  userId: string;
  nonce: string;
}): string {
  return `test:${input.channel}:${input.userId}:${input.nonce}`;
}

export type DeliveryTarget = {
  userId: string;
  destination: string;
  /** True when the person is on the on-call roster rather than all staff. */
  onCallPosition: number | null;
};

/**
 * Who may receive an external message for this alert.
 *
 * Only active platform staff, only on a channel they have proven they control,
 * and never the person the finding is about. Bounded, so one alert cannot fan
 * out without limit.
 */
export async function resolveChannelRecipients(
  db: AppDatabase,
  input: {
    channel: NotificationChannel;
    subjectUserId?: string | null;
    /** When set, only these people are considered (the on-call tier). */
    restrictToUserIds?: readonly string[];
  },
): Promise<DeliveryTarget[]> {
  if (input.channel === 'in_app') return [];

  const conditions = [
    eq(users.status, 'active'),
    inArray(users.platformRole, ['owner', 'admin']),
    eq(securityDestinations.channel, input.channel),
    sql`${securityDestinations.verifiedAt} is not null`,
  ];
  if (input.subjectUserId) conditions.push(ne(users.id, input.subjectUserId));
  if (input.restrictToUserIds) {
    if (input.restrictToUserIds.length === 0) return [];
    conditions.push(inArray(users.id, [...input.restrictToUserIds]));
  }

  const rows = await db
    .select({ userId: users.id, destination: securityDestinations.destination })
    .from(users)
    .innerJoin(securityDestinations, eq(securityDestinations.userId, users.id))
    .where(and(...conditions))
    .orderBy(asc(users.email))
    .limit(DELIVERY_POLICY.maxRecipientsPerChannel);

  return rows.map((row) => ({ ...row, onCallPosition: null }));
}

/**
 * The on-call tier for an escalation: the first `positions` people on the
 * roster, per channel, in a deterministic order.
 */
export async function resolveOnCallTargets(
  db: AppDatabase,
  input: {
    channel: NotificationChannel;
    subjectUserId?: string | null;
    positions?: number;
  },
): Promise<DeliveryTarget[]> {
  const positions = Math.min(Math.max(input.positions ?? 2, 1), 20);

  const conditions = [
    eq(securityOnCallEntries.channel, input.channel),
    eq(securityOnCallEntries.active, true),
    sql`${securityOnCallEntries.position} <= ${positions}`,
    eq(users.status, 'active'),
    sql`${securityDestinations.verifiedAt} is not null`,
    eq(securityDestinations.channel, input.channel),
  ];
  if (input.subjectUserId) conditions.push(ne(users.id, input.subjectUserId));

  const rows = await db
    .select({
      userId: users.id,
      destination: securityDestinations.destination,
      position: securityOnCallEntries.position,
    })
    .from(securityOnCallEntries)
    .innerJoin(users, eq(users.id, securityOnCallEntries.userId))
    .innerJoin(
      securityDestinations,
      and(
        eq(securityDestinations.userId, securityOnCallEntries.userId),
        eq(securityDestinations.channel, securityOnCallEntries.channel),
      ),
    )
    .where(and(...conditions))
    .orderBy(asc(securityOnCallEntries.position), asc(users.id))
    .limit(DELIVERY_POLICY.maxRecipientsPerChannel);

  return rows.map((row) => ({
    userId: row.userId,
    destination: row.destination,
    onCallPosition: row.position,
  }));
}

export type PlanReport = {
  created: number;
  channels: NotificationChannel[];
  skipped: { channel: NotificationChannel; reason: string }[];
};

/**
 * Creates the outbound rows for one alert generation.
 *
 * Called inside the transaction that marks the alert delivered, so an alert is
 * never `delivered` without its outbound rows existing, and a rolled-back
 * delivery leaves no half-planned messages. Re-running it creates nothing new:
 * the idempotency key is unique.
 */
export async function planAlertDeliveries(
  db: AppDatabase,
  input: {
    alertId: string;
    priority: SecurityAlertPriority;
    subjectUserId?: string | null;
    generation?: number;
    now: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<PlanReport> {
  const generation = input.generation ?? 1;
  const env = input.env ?? process.env;
  const report: PlanReport = { created: 0, channels: [], skipped: [] };

  const plan = channelPlan(input.priority).filter((channel) => channel !== 'in_app');

  for (const channel of plan) {
    const [row] = await db
      .select()
      .from(securityChannels)
      .where(eq(securityChannels.channel, channel))
      .limit(1);

    const resolved = resolveChannel(channel, (row as ChannelRow | undefined) ?? null, env);
    if (!isUsable(resolved.status)) {
      report.skipped.push({ channel, reason: resolved.reason });
      continue;
    }

    const targets =
      generation > 1
        ? await resolveOnCallTargets(db, {
            channel,
            subjectUserId: input.subjectUserId,
            positions: generation,
          })
        : await resolveChannelRecipients(db, {
            channel,
            subjectUserId: input.subjectUserId,
          });

    if (targets.length === 0) {
      report.skipped.push({
        channel,
        reason:
          generation > 1
            ? 'Nobody on the on-call roster has a verified destination on this channel.'
            : 'No security reviewer has a verified destination on this channel.',
      });
      continue;
    }

    const deferred = deferredUntil(input.priority, channel, input.now);

    const inserted = await db
      .insert(securityDeliveries)
      .values(
        targets.map((target) => ({
          alertId: input.alertId,
          channel,
          generation,
          recipientUserId: target.userId,
          destination: target.destination,
          state: 'queued' as const,
          idempotencyKey: idempotencyKey({
            alertId: input.alertId,
            channel,
            generation,
            recipientUserId: target.userId,
          }),
          nextAttemptAt: deferred,
          updatedAt: input.now,
        })),
      )
      .onConflictDoNothing({ target: securityDeliveries.idempotencyKey })
      .returning({ id: securityDeliveries.id });

    report.created += inserted.length;
    report.channels.push(channel);
  }

  return report;
}

export type SendReport = {
  examined: number;
  accepted: number;
  failed: number;
  dead: number;
  skipped: number;
  /** Rows left alone because their channel is not usable right now. */
  unavailable: number;
};

const DEFAULT_BATCH = 25;

type MessageRow = {
  channel: NotificationChannel;
  destination: string;
  idempotencyKey: string;
};

type MessageFacts = {
  reference: string;
  priority: SecurityAlertPriority;
  level: string;
  category: string;
  raisedAt: Date;
  alertId: string;
};

function messageFor(
  row: MessageRow,
  facts: MessageFacts,
  env: Record<string, string | undefined>,
): OutboundMessage {
  const built = buildAlertMessage(row.channel, facts, appBaseUrl(env));
  return {
    to: row.destination,
    subject: built.subject,
    body: built.body,
    reference: facts.reference,
    idempotencyKey: row.idempotencyKey,
    linkUrl: built.linkUrl,
    severity:
      facts.priority === 'urgent' ? 'critical' : facts.priority === 'high' ? 'error' : 'warning',
  };
}

/**
 * Sends every due row, bounded.
 *
 * Each row is independent: a provider timeout on SMS does not stop email, and a
 * permanent rejection marks only its own row `dead`.
 */
export async function sendDueDeliveries(
  db: AppDatabase,
  options: { now?: Date; limit?: number; env?: Record<string, string | undefined> } = {},
): Promise<SendReport> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_BATCH, 1), 100);

  const due = await db
    .select({
      id: securityDeliveries.id,
      alertId: securityDeliveries.alertId,
      channel: securityDeliveries.channel,
      destination: securityDeliveries.destination,
      idempotencyKey: securityDeliveries.idempotencyKey,
      attempts: securityDeliveries.attempts,
      reference: securityAlerts.reference,
      priority: securityAlerts.priority,
      level: securityAlerts.level,
      category: securityAlerts.category,
      raisedAt: securityAlerts.createdAt,
    })
    .from(securityDeliveries)
    .innerJoin(securityAlerts, eq(securityAlerts.id, securityDeliveries.alertId))
    .where(
      and(
        inArray(securityDeliveries.state, ['queued', 'failed']),
        lt(securityDeliveries.attempts, DELIVERY_POLICY.maxAttempts),
        or(
          isNull(securityDeliveries.nextAttemptAt),
          sql`${securityDeliveries.nextAttemptAt} <= ${now}`,
        ),
      ),
    )
    .orderBy(asc(securityDeliveries.createdAt))
    .limit(limit);

  const report: SendReport = {
    examined: due.length,
    accepted: 0,
    failed: 0,
    dead: 0,
    skipped: 0,
    unavailable: 0,
  };

  for (const row of due) {
    const [channelRow] = await db
      .select()
      .from(securityChannels)
      .where(eq(securityChannels.channel, row.channel))
      .limit(1);
    const resolved = resolveChannel(
      row.channel,
      (channelRow as ChannelRow | undefined) ?? null,
      env,
    );

    if (!isUsable(resolved.status) || !resolved.adapter) {
      await db
        .update(securityDeliveries)
        .set({ state: 'skipped', outcomeNote: resolved.reason, updatedAt: now })
        .where(
          and(
            eq(securityDeliveries.id, row.id),
            inArray(securityDeliveries.state, ['queued', 'failed']),
          ),
        );
      report.unavailable += 1;
      continue;
    }

    const claimed = await db
      .update(securityDeliveries)
      .set({
        state: 'claimed',
        attempts: sql`${securityDeliveries.attempts} + 1`,
        submittedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(securityDeliveries.id, row.id),
          inArray(securityDeliveries.state, ['queued', 'failed']),
          lt(securityDeliveries.attempts, DELIVERY_POLICY.maxAttempts),
        ),
      )
      .returning({ attempt: securityDeliveries.attempts });

    if (claimed.length === 0) {
      report.skipped += 1;
      continue;
    }
    const attempt = Number(claimed[0]!.attempt);

    const message = messageFor(
      row,
      {
        reference: row.reference,
        priority: row.priority,
        level: row.level,
        category: row.category,
        raisedAt: row.raisedAt,
        alertId: row.alertId!,
      },
      env,
    );

    let result: SendResult;
    try {
      result = await resolved.adapter.send(message, { timeoutMs: 10_000, now });
    } catch {
      result = {
        ok: false,
        retryable: true,
        reason: 'The provider adapter failed unexpectedly. Nothing was confirmed.',
      };
    }

    if (result.ok) {
      await db
        .update(securityDeliveries)
        .set({
          state: 'accepted',
          provider: resolved.adapter.name,
          providerMessageId: result.providerMessageId,
          acceptedAt: now,
          lastError: null,
          outcomeNote: null,
          updatedAt: now,
        })
        .where(eq(securityDeliveries.id, row.id));

      await markChannelDelivery(db, row.channel, now, null);
      await recordAuditEvent(db, {
        actorType: 'system',
        action: 'security.delivery.accepted',
        entityType: 'security_delivery',
        entityId: row.id,
        metadata: {
          alert: row.reference,
          channel: row.channel,
          provider: resolved.adapter.name,
          attempt,
        },
      });
      report.accepted += 1;
      continue;
    }

    const exhausted = !result.retryable || attempt >= DELIVERY_POLICY.maxAttempts;

    await db
      .update(securityDeliveries)
      .set(
        exhausted
          ? {
              state: 'dead',
              lastError: result.reason,
              deadAt: now,
              updatedAt: now,
            }
          : {
              state: 'failed',
              lastError: result.reason,
              nextAttemptAt: new Date(now.getTime() + backoffMinutesFor(attempt) * 60 * 1000),
              updatedAt: now,
            },
      )
      .where(eq(securityDeliveries.id, row.id));

    await markChannelDelivery(db, row.channel, now, result.reason);

    if (exhausted) {
      await recordAuditEvent(db, {
        actorType: 'system',
        action: 'security.delivery.dead',
        entityType: 'security_delivery',
        entityId: row.id,
        metadata: {
          alert: row.reference,
          channel: row.channel,
          attempt,
          retryable: result.retryable,
        },
      });
      report.dead += 1;
    } else {
      report.failed += 1;
    }
  }

  return report;
}

async function markChannelDelivery(
  db: AppDatabase,
  channel: NotificationChannel,
  now: Date,
  error: string | null,
): Promise<void> {
  await db
    .update(securityChannels)
    .set({ lastDeliveryAt: now, lastDeliveryError: error, updatedAt: now })
    .where(eq(securityChannels.channel, channel));
}

/**
 * Returns a claim whose worker disappeared back to the queue, or marks it dead
 * when its retry budget is already spent. This is what makes an interrupted
 * process recoverable without a second scheduler.
 */
export async function recoverStaleClaims(
  db: AppDatabase,
  options: { now?: Date } = {},
): Promise<{ requeued: number; dead: number }> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - DELIVERY_POLICY.claimTimeoutMinutes * 60 * 1000);

  const stale = await db
    .select({
      id: securityDeliveries.id,
      attempts: securityDeliveries.attempts,
    })
    .from(securityDeliveries)
    .where(and(eq(securityDeliveries.state, 'claimed'), lt(securityDeliveries.updatedAt, cutoff)));

  let requeued = 0;
  let dead = 0;
  for (const row of stale) {
    const exhausted = Number(row.attempts) >= DELIVERY_POLICY.maxAttempts;
    await db
      .update(securityDeliveries)
      .set(
        exhausted
          ? {
              state: 'dead',
              deadAt: now,
              lastError: 'The sending process stopped before the provider answered.',
              updatedAt: now,
            }
          : {
              state: 'queued',
              nextAttemptAt: now,
              lastError: 'The sending process stopped before the provider answered; retrying.',
              updatedAt: now,
            },
      )
      .where(and(eq(securityDeliveries.id, row.id), eq(securityDeliveries.state, 'claimed')));
    if (exhausted) dead += 1;
    else requeued += 1;
  }

  return { requeued, dead };
}

/**
 * Cancels messages that no longer make sense: the alert was acknowledged,
 * resolved or suppressed before they went out. A cancelled row keeps its reason
 * and is never sent afterwards.
 */
export async function cancelPendingDeliveries(
  db: AppDatabase,
  input: { alertId: string; reason: string; now?: Date },
): Promise<number> {
  const now = input.now ?? new Date();
  const rows = await db
    .update(securityDeliveries)
    .set({ state: 'cancelled', outcomeNote: input.reason, updatedAt: now })
    .where(
      and(
        eq(securityDeliveries.alertId, input.alertId),
        inArray(securityDeliveries.state, ['queued', 'failed']),
      ),
    )
    .returning({ id: securityDeliveries.id });

  return rows.length;
}

export type DeliveryView = {
  id: string;
  channel: NotificationChannel;
  generation: number;
  state: string;
  attempts: number;
  provider: string | null;
  providerMessageId: string | null;
  lastError: string | null;
  outcomeNote: string | null;
  acceptedAt: Date | null;
  deliveredAt: Date | null;
  deadAt: Date | null;
  createdAt: Date;
  recipientEmail: string | null;
};

/** One alert's outbound history. The destination is masked; the error is safe. */
export async function listAlertDeliveries(
  db: AppDatabase,
  input: { alertId: string },
): Promise<DeliveryView[]> {
  const rows = await db
    .select({
      id: securityDeliveries.id,
      channel: securityDeliveries.channel,
      generation: securityDeliveries.generation,
      state: securityDeliveries.state,
      attempts: securityDeliveries.attempts,
      provider: securityDeliveries.provider,
      providerMessageId: securityDeliveries.providerMessageId,
      lastError: securityDeliveries.lastError,
      outcomeNote: securityDeliveries.outcomeNote,
      acceptedAt: securityDeliveries.acceptedAt,
      deliveredAt: securityDeliveries.deliveredAt,
      deadAt: securityDeliveries.deadAt,
      createdAt: securityDeliveries.createdAt,
      recipientEmail: users.email,
    })
    .from(securityDeliveries)
    .leftJoin(users, eq(users.id, securityDeliveries.recipientUserId))
    .where(eq(securityDeliveries.alertId, input.alertId))
    .orderBy(asc(securityDeliveries.createdAt));

  return rows;
}

export type TestDeliveryResult =
  | { ok: true; channel: NotificationChannel; provider: string; providerMessageId: string | null }
  | { ok: false; reason: string };

/**
 * An explicitly authorised test delivery.
 *
 * The destination is always the caller's own verified destination for that
 * channel: an operator cannot use this to message somebody else, and a
 * destination that has not been proven cannot be used at all. A test message is
 * recorded as a delivery row so its result is inspectable afterwards, and it
 * only marks the channel verified when the provider accepted it.
 */
export async function sendTestDelivery(
  db: AppDatabase,
  input: {
    channel: NotificationChannel;
    userId: string;
    now?: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<TestDeliveryResult> {
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;

  if (input.channel === 'in_app') {
    return { ok: false, reason: 'In-app notifications need no test: they are written directly.' };
  }

  const [channelRow] = await db
    .select()
    .from(securityChannels)
    .where(eq(securityChannels.channel, input.channel))
    .limit(1);

  const resolved = resolveChannel(
    input.channel,
    (channelRow as ChannelRow | undefined) ?? null,
    env,
  );

  if (resolved.status === 'not_implemented' || resolved.status === 'not_configured') {
    return { ok: false, reason: resolved.reason };
  }
  if (!resolved.adapter) return { ok: false, reason: resolved.reason };

  const [destination] = await db
    .select({
      destination: securityDestinations.destination,
      verifiedAt: securityDestinations.verifiedAt,
    })
    .from(securityDestinations)
    .where(
      and(
        eq(securityDestinations.userId, input.userId),
        eq(securityDestinations.channel, input.channel),
      ),
    )
    .limit(1);

  if (!destination) {
    return {
      ok: false,
      reason: 'Add and confirm your own destination for this channel before testing it.',
    };
  }
  if (!destination.verifiedAt) {
    return { ok: false, reason: 'Your destination for this channel is not confirmed yet.' };
  }

  const key = testIdempotencyKey({
    channel: input.channel,
    userId: input.userId,
    nonce: now.toISOString(),
  });

  const [row] = await db
    .insert(securityDeliveries)
    .values({
      alertId: null,
      channel: input.channel,
      generation: 1,
      recipientUserId: input.userId,
      destination: destination.destination,
      state: 'claimed',
      attempts: 1,
      idempotencyKey: key,
      testDestination: true,
      submittedAt: now,
      updatedAt: now,
    })
    .returning({ id: securityDeliveries.id });

  const message: OutboundMessage = {
    to: destination.destination,
    subject: 'CARAVAN test notification',
    body: [
      'This is a test of CARAVAN security notifications.',
      'It was requested from the security console and proves the provider accepts this destination.',
      'It is not an alert, and nothing is wrong.',
    ].join('\n'),
    reference: 'TEST',
    idempotencyKey: key,
    linkUrl: `${appBaseUrl(env)}/admin/security/channels`,
    severity: 'info',
  };

  let result: SendResult;
  try {
    result = await resolved.adapter.send(message, { timeoutMs: 10_000, now });
  } catch {
    result = {
      ok: false,
      retryable: true,
      reason: 'The provider adapter failed unexpectedly. Nothing was confirmed.',
    };
  }

  if (result.ok) {
    await db
      .update(securityDeliveries)
      .set({
        state: 'accepted',
        provider: resolved.adapter.name,
        providerMessageId: result.providerMessageId,
        acceptedAt: now,
        updatedAt: now,
      })
      .where(eq(securityDeliveries.id, row!.id));

    await db
      .update(securityChannels)
      .set({
        lastVerifiedAt: now,
        lastVerificationError: null,
        lastDeliveryAt: now,
        lastDeliveryError: null,
        updatedAt: now,
      })
      .where(eq(securityChannels.channel, input.channel));

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.userId,
      action: 'security.channel.test_accepted',
      entityType: 'security_channel',
      entityId: channelRow?.id ?? null,
      metadata: { channel: input.channel, provider: resolved.adapter.name },
    });

    return {
      ok: true,
      channel: input.channel,
      provider: resolved.adapter.name,
      providerMessageId: result.providerMessageId,
    };
  }

  await db
    .update(securityDeliveries)
    .set({ state: 'dead', lastError: result.reason, deadAt: now, updatedAt: now })
    .where(eq(securityDeliveries.id, row!.id));

  await db
    .update(securityChannels)
    .set({
      lastVerificationError: result.reason,
      lastDeliveryAt: now,
      lastDeliveryError: result.reason,
      updatedAt: now,
    })
    .where(eq(securityChannels.channel, input.channel));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.userId,
    action: 'security.channel.test_failed',
    entityType: 'security_channel',
    entityId: channelRow?.id ?? null,
    metadata: { channel: input.channel, provider: resolved.adapter.name },
  });

  return { ok: false, reason: result.reason };
}

/** Channel rows for the console, with the adapter's status resolved honestly. */
export async function describeChannels(
  db: AppDatabase,
  env: Record<string, string | undefined> = process.env,
): Promise<ResolvedChannel[]> {
  const rows = await db.select().from(securityChannels);
  const byChannel = new Map(rows.map((row) => [row.channel, row as ChannelRow]));

  return (['in_app', 'email', 'sms', 'pager', 'push'] as const).map((channel) =>
    resolveChannel(channel, byChannel.get(channel) ?? null, env),
  );
}
