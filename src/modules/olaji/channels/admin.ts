import { and, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { securityAlerts, securityChannels, securityDeliveries, users } from '@/server/db/schema';
import { recordAuditEvent } from '@/modules/audit/audit';
import { appBaseUrl } from '@/lib/app-url';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from '../access';
import {
  IMPLEMENTED_PROVIDERS,
  resolveChannel,
  resolveProvider,
  type ChannelRow,
  type ChannelStatus,
  type ResolvedChannel,
} from './config';
import type { NotificationChannel } from './contract';
import {
  confirmDestination,
  listDestinations,
  maskDestination,
  setDestination,
  type DestinationChannel,
} from './destinations';
import { describeChannels } from './delivery';

/**
 * Channel administration.
 *
 * Two things can be changed at runtime and nothing else: whether a channel is
 * on, and which implemented provider it uses. Credentials are never editable
 * here — they come from the environment — and thresholds, quiet hours and retry
 * policy stay in code, where a change goes through review.
 *
 * Every change carries a written reason and lands in the audit trail.
 */

export type ChannelAdminView = ResolvedChannel & {
  enabled: boolean;
  senderIdentity: string | null;
  lastVerifiedAt: Date | null;
  lastDeliveryAt: Date | null;
  lastDeliveryError: string | null;
  updatedAt: Date | null;
  updatedByEmail: string | null;
};

export type ChannelHistoryRow = {
  id: string;
  state: string;
  channel: NotificationChannel;
  attempts: number;
  provider: string | null;
  lastError: string | null;
  outcomeNote: string | null;
  acceptedAt: Date | null;
  deliveredAt: Date | null;
  deadAt: Date | null;
  createdAt: Date;
  recipientEmail: string | null;
  alertReference: string | null;
};

export async function listChannelsForAdmin(
  db: AppDatabase,
  env: Record<string, string | undefined> = process.env,
): Promise<ChannelAdminView[]> {
  const rows = await db
    .select({
      row: securityChannels,
      updatedByEmail: users.email,
    })
    .from(securityChannels)
    .leftJoin(users, eq(users.id, securityChannels.updatedByUserId));

  const byChannel = new Map(rows.map((entry) => [entry.row.channel, entry]));
  const resolved = await describeChannels(db, env);

  return resolved.map((channel) => {
    const stored = byChannel.get(channel.channel);
    return {
      ...channel,
      enabled: stored?.row.enabled ?? false,
      senderIdentity: stored?.row.senderIdentity ?? null,
      lastVerifiedAt: stored?.row.lastVerifiedAt ?? null,
      lastDeliveryAt: stored?.row.lastDeliveryAt ?? null,
      lastDeliveryError: stored?.row.lastDeliveryError ?? null,
      updatedAt: stored?.row.updatedAt ?? null,
      updatedByEmail: stored?.updatedByEmail ?? null,
    };
  });
}

export type ChannelUpdate =
  { ok: true; status: ChannelStatus; reason: string } | { ok: false; reason: string };

export async function configureChannel(
  db: AppDatabase,
  input: {
    actor: Actor;
    channel: NotificationChannel;
    enabled: boolean;
    provider?: string | null;
    senderIdentity?: string | null;
    reason: string;
    now?: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<ChannelUpdate> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;

  if (input.channel === 'in_app') {
    return {
      ok: false,
      reason: 'In-app notifications are always on and have no provider to configure.',
    };
  }
  if (input.channel === 'push') {
    return {
      ok: false,
      reason: 'Web Push is not implemented in this build, so it cannot be configured.',
    };
  }

  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) {
    return { ok: false, reason: 'Explain the change in 10–500 characters.' };
  }

  const provider = input.provider?.trim().toLowerCase() || null;
  if (provider && !IMPLEMENTED_PROVIDERS[input.channel].includes(provider)) {
    return {
      ok: false,
      reason: `"${provider}" is not an implemented provider for ${input.channel}. Choose one of: ${IMPLEMENTED_PROVIDERS[input.channel].join(', ')}.`,
    };
  }

  const senderIdentity = input.senderIdentity?.trim() || null;
  if (senderIdentity && senderIdentity.length > 200) {
    return { ok: false, reason: 'The sender identity must be 200 characters or fewer.' };
  }

  const [previous] = await db
    .select()
    .from(securityChannels)
    .where(eq(securityChannels.channel, input.channel))
    .limit(1);

  // Switching the provider or the sender identity invalidates the proof: a test
  // that passed against one configuration says nothing about another.
  const configChanged =
    (previous?.provider ?? null) !== provider ||
    (previous?.senderIdentity ?? null) !== senderIdentity;

  await db
    .insert(securityChannels)
    .values({
      channel: input.channel,
      enabled: input.enabled,
      provider,
      senderIdentity,
      reason,
      updatedByUserId: input.actor.userId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: securityChannels.channel,
      set: {
        enabled: input.enabled,
        provider,
        senderIdentity,
        reason,
        updatedByUserId: input.actor.userId,
        updatedAt: now,
        ...(configChanged ? { lastVerifiedAt: null, lastVerificationError: null } : {}),
      },
    });

  const [row] = await db
    .select()
    .from(securityChannels)
    .where(eq(securityChannels.channel, input.channel))
    .limit(1);

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.channel.updated',
    entityType: 'security_channel',
    entityId: row?.id ?? null,
    metadata: {
      channel: input.channel,
      enabled: input.enabled,
      provider,
      previousEnabled: previous?.enabled ?? null,
      previousProvider: previous?.provider ?? null,
      verificationCleared: configChanged,
    },
  });

  const resolved = resolveChannel(input.channel, (row as ChannelRow | undefined) ?? null, env);

  return { ok: true, status: resolved.status, reason: resolved.reason };
}

export type DestinationCodeRequest =
  | { ok: true; masked: string; channel: DestinationChannel; delivered: boolean; note: string }
  | { ok: false; reason: string };

/**
 * Issues a confirmation code to the caller's own destination.
 *
 * This is the only message that may be sent to an unverified destination, and it
 * exists so a person can prove control of it. It is bounded: one destination per
 * channel per person, a fifteen-minute window and five attempts. The code is
 * never returned to the browser; it is sent to the destination itself.
 */
export async function requestDestinationCode(
  db: AppDatabase,
  input: {
    actor: Actor;
    channel: DestinationChannel;
    destination: string;
    now?: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<DestinationCodeRequest> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;

  const provider = resolveProvider(input.channel, env);
  if (!provider.ok) return { ok: false, reason: provider.reason };

  const saved = await setDestination(db, {
    userId: input.actor.userId,
    channel: input.channel,
    destination: input.destination,
    now,
    env,
  });
  if (!saved.ok) return saved;

  const masked = maskDestination(input.channel, saved.destination);
  const result = await provider.adapter.send(
    {
      to: saved.destination,
      subject: 'CARAVAN destination confirmation',
      body: `Your CARAVAN confirmation code is ${saved.code}. It expires in 15 minutes. If you did not ask for this, ignore the message.`,
      reference: 'CONFIRM',
      idempotencyKey: `confirm:${input.channel}:${input.actor.userId}:${now.toISOString()}`,
      linkUrl: `${appBaseUrl(env)}/admin/security/on-call`,
    },
    { timeoutMs: 10_000, now },
  );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'security.destination.code_requested',
    entityType: 'security_destination',
    entityId: `${input.actor.userId}:${input.channel}`,
    metadata: {
      channel: input.channel,
      provider: provider.adapter.name,
      accepted: result.ok,
    },
  });

  if (!result.ok) {
    return {
      ok: false,
      reason: `The confirmation message could not be sent: ${result.reason}`,
    };
  }

  return {
    ok: true,
    masked,
    channel: input.channel,
    delivered: false,
    note: `A confirmation code was sent to ${masked}. It is not shown here.`,
  };
}

export async function confirmDestinationCode(
  db: AppDatabase,
  input: {
    actor: Actor;
    channel: DestinationChannel;
    code: string;
    now?: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  assertSecurityManage(input.actor);

  const result = await confirmDestination(db, {
    userId: input.actor.userId,
    channel: input.channel,
    code: input.code,
    now: input.now,
    env: input.env,
  });

  if (result.ok) {
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.destination.verified',
      entityType: 'security_destination',
      entityId: `${input.actor.userId}:${input.channel}`,
      metadata: { channel: input.channel },
    });
  }

  return result;
}

export async function myDestinations(db: AppDatabase, actor: Actor) {
  return listDestinations(db, { userId: actor.userId });
}

/** Recent outbound messages across all channels, for the channels console. */
export async function recentDeliveries(
  db: AppDatabase,
  options: { channel?: NotificationChannel; limit?: number } = {},
): Promise<ChannelHistoryRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const conditions = options.channel ? [eq(securityDeliveries.channel, options.channel)] : [];

  return db
    .select({
      id: securityDeliveries.id,
      state: securityDeliveries.state,
      channel: securityDeliveries.channel,
      attempts: securityDeliveries.attempts,
      provider: securityDeliveries.provider,
      lastError: securityDeliveries.lastError,
      outcomeNote: securityDeliveries.outcomeNote,
      acceptedAt: securityDeliveries.acceptedAt,
      deliveredAt: securityDeliveries.deliveredAt,
      deadAt: securityDeliveries.deadAt,
      createdAt: securityDeliveries.createdAt,
      recipientEmail: users.email,
      alertReference: securityAlerts.reference,
    })
    .from(securityDeliveries)
    .leftJoin(users, eq(users.id, securityDeliveries.recipientUserId))
    .leftJoin(securityAlerts, eq(securityAlerts.id, securityDeliveries.alertId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityDeliveries.createdAt))
    .limit(limit);
}
