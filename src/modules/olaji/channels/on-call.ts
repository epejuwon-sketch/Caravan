import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  securityAlerts,
  securityDestinations,
  securityOnCallEntries,
  users,
} from '@/server/db/schema';
import type { NotificationChannel } from './contract';

/**
 * The on-call roster.
 *
 * A roster row is a person on a channel at a position. Position 1 is contacted
 * first, position 2 is the backup, and so on. Ordering is deterministic
 * (position, then user id) so two workers reading the same roster page the same
 * person.
 *
 * Only someone who can already read security alerts and has proven a destination
 * on that channel may be put on the roster: the roster cannot be used to widen
 * who sees security records.
 */

export const MAX_ON_CALL_POSITION = 20;

export type RosterEntry = {
  id: string;
  userId: string;
  email: string;
  displayName: string | null;
  channel: NotificationChannel;
  position: number;
  active: boolean;
  maskedDestination: string | null;
  destinationVerified: boolean;
};

export async function listOnCallRoster(db: AppDatabase): Promise<RosterEntry[]> {
  const rows = await db
    .select({
      id: securityOnCallEntries.id,
      userId: securityOnCallEntries.userId,
      email: users.email,
      displayName: users.displayName,
      channel: securityOnCallEntries.channel,
      position: securityOnCallEntries.position,
      active: securityOnCallEntries.active,
      destination: securityDestinations.destination,
      verifiedAt: securityDestinations.verifiedAt,
    })
    .from(securityOnCallEntries)
    .innerJoin(users, eq(users.id, securityOnCallEntries.userId))
    .leftJoin(
      securityDestinations,
      and(
        eq(securityDestinations.userId, securityOnCallEntries.userId),
        eq(securityDestinations.channel, securityOnCallEntries.channel),
      ),
    )
    .orderBy(asc(securityOnCallEntries.position), asc(users.email));

  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    email: row.email,
    displayName: row.displayName,
    channel: row.channel,
    position: row.position,
    active: row.active,
    maskedDestination: row.destination ? mask(row.channel, row.destination) : null,
    destinationVerified: row.verifiedAt !== null,
  }));
}

function mask(channel: NotificationChannel, value: string): string {
  if (channel === 'email') {
    const [local, domain] = value.split('@');
    return `${(local ?? '').slice(0, 2)}***@${domain ?? ''}`;
  }
  if (channel === 'sms') return `${value.slice(0, 4)}***${value.slice(-3)}`;
  return `${value.slice(0, 4)}********`;
}

/** People who may be placed on the roster: active platform staff with the read permission. */
export async function listRosterCandidates(
  db: AppDatabase,
): Promise<{ id: string; email: string; displayName: string }[]> {
  return db
    .select({ id: users.id, email: users.email, displayName: users.displayName })
    .from(users)
    .where(and(eq(users.status, 'active'), inArray(users.platformRole, ['owner', 'admin'])))
    .orderBy(asc(users.email))
    .limit(50);
}

export type RosterMutation = { ok: true } | { ok: false; reason: string };

export async function setOnCallEntry(
  db: AppDatabase,
  input: {
    actorUserId: string;
    userId: string;
    channel: NotificationChannel;
    position: number;
    active?: boolean;
    now?: Date;
  },
): Promise<RosterMutation> {
  const now = input.now ?? new Date();

  if (input.channel === 'push') {
    return { ok: false, reason: 'Web Push is not implemented, so nobody can be on call for it.' };
  }
  if (
    !Number.isInteger(input.position) ||
    input.position < 1 ||
    input.position > MAX_ON_CALL_POSITION
  ) {
    return {
      ok: false,
      reason: `Position must be a whole number from 1 to ${MAX_ON_CALL_POSITION}.`,
    };
  }

  const [target] = await db
    .select({ id: users.id, status: users.status, platformRole: users.platformRole })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!target) return { ok: false, reason: 'That account does not exist.' };
  if (target.status !== 'active') {
    return { ok: false, reason: 'Only an active account can be on call.' };
  }
  if (target.platformRole !== 'owner' && target.platformRole !== 'admin') {
    return {
      ok: false,
      reason:
        'Only platform owners and administrators can read security alerts, so only they can be on call.',
    };
  }

  if (input.channel !== 'in_app') {
    const [destination] = await db
      .select({ verifiedAt: securityDestinations.verifiedAt })
      .from(securityDestinations)
      .where(
        and(
          eq(securityDestinations.userId, input.userId),
          eq(securityDestinations.channel, input.channel),
        ),
      )
      .limit(1);

    if (!destination?.verifiedAt) {
      return {
        ok: false,
        reason:
          'That reviewer has no confirmed destination on this channel. Ask them to add and confirm one first.',
      };
    }
  }

  await db
    .insert(securityOnCallEntries)
    .values({
      userId: input.userId,
      channel: input.channel,
      position: input.position,
      active: input.active ?? true,
      updatedByUserId: input.actorUserId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [securityOnCallEntries.userId, securityOnCallEntries.channel],
      set: {
        position: input.position,
        active: input.active ?? true,
        updatedByUserId: input.actorUserId,
        updatedAt: now,
      },
    });

  return { ok: true };
}

export async function removeOnCallEntry(
  db: AppDatabase,
  input: { userId: string; channel: NotificationChannel },
): Promise<boolean> {
  const rows = await db
    .delete(securityOnCallEntries)
    .where(
      and(
        eq(securityOnCallEntries.userId, input.userId),
        eq(securityOnCallEntries.channel, input.channel),
      ),
    )
    .returning({ id: securityOnCallEntries.id });

  return rows.length > 0;
}

export type CurrentEscalation = {
  id: string;
  reference: string;
  priority: string;
  state: string;
  escalationCount: number;
  escalatedAt: Date | null;
  createdAt: Date;
  assignedToEmail: string | null;
};

/**
 * Alerts that are still open and have escalated, plus open high/urgent alerts
 * that have not been acknowledged. This is what "current unresolved
 * escalations" means: somebody should be looking, and the clock is running.
 */
export async function listCurrentEscalations(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<CurrentEscalation[]> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);

  const rows = await db
    .select({
      id: securityAlerts.id,
      reference: securityAlerts.reference,
      priority: securityAlerts.priority,
      state: securityAlerts.state,
      escalationCount: securityAlerts.escalationCount,
      escalatedAt: securityAlerts.escalatedAt,
      createdAt: securityAlerts.createdAt,
      assignedToEmail: users.email,
    })
    .from(securityAlerts)
    .leftJoin(users, eq(users.id, securityAlerts.assignedToUserId))
    .where(
      and(
        inArray(securityAlerts.state, ['delivered', 'acknowledged', 'escalated']),
        inArray(securityAlerts.priority, ['high', 'urgent']),
      ),
    )
    .orderBy(sql`${securityAlerts.escalatedAt} desc nulls last`, asc(securityAlerts.createdAt))
    .limit(limit);

  return rows;
}
