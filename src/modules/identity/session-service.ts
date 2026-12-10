import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { organisationMembers, sessions, users } from '@/server/db/schema';
import type { SessionRevokeReason } from '@/server/db/schema/auth';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from './permissions';
import {
  getSessionPolicy,
  type SessionContext,
  type SessionPolicy,
  type SessionRecord,
} from './session';
import { generateOpaqueToken, hashToken, truncateUserAgent } from './tokens';

export type SessionResolution =
  | { status: 'active'; context: SessionContext }
  | { status: 'unknown' | 'expired' | 'revoked' | 'inactive_user' };

export type CreatedSession = {
  token: string;
  record: SessionRecord;
};

export type CreateSessionInput = {
  userId: string;
  ipHash?: string | null;
  userAgent?: string | null;
  policy?: SessionPolicy;
  now?: Date;
};

function toRecord(row: {
  id: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
}): SessionRecord {
  return {
    id: row.id,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    absoluteExpiresAt: row.absoluteExpiresAt,
  };
}

/**
 * Issues a brand new session. Sign-in never reuses a pre-authentication
 * identifier, which removes session fixation as an attack path.
 */
export async function createSession(
  db: AppDatabase,
  input: CreateSessionInput,
): Promise<CreatedSession> {
  const policy = input.policy ?? getSessionPolicy();
  const now = input.now ?? new Date();
  const token = generateOpaqueToken();

  const expiresAt = new Date(now.getTime() + policy.idleTimeoutMs);
  const absoluteExpiresAt = new Date(now.getTime() + policy.absoluteTimeoutMs);

  const [row] = await db
    .insert(sessions)
    .values({
      userId: input.userId,
      tokenHash: hashToken(token),
      expiresAt,
      absoluteExpiresAt,
      lastUsedAt: now,
      ipHash: input.ipHash ?? null,
      userAgent: truncateUserAgent(input.userAgent),
    })
    .returning({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      absoluteExpiresAt: sessions.absoluteExpiresAt,
    });

  if (!row) {
    throw new Error('Session could not be created.');
  }

  return { token, record: toRecord(row) };
}

async function loadMemberships(db: AppDatabase, userId: string) {
  return db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));
}

/**
 * Validates a raw session token. Rejects revoked, expired and idle-timed-out
 * sessions, and accounts that are suspended, deactivated or deleted — an
 * existing cookie cannot outlive the account state.
 */
export async function resolveSession(
  db: AppDatabase,
  token: string | null | undefined,
  options: { policy?: SessionPolicy; now?: Date } = {},
): Promise<SessionResolution> {
  if (!token) {
    return { status: 'unknown' };
  }

  const policy = options.policy ?? getSessionPolicy();
  const now = options.now ?? new Date();

  const [row] = await db
    .select({
      session: {
        id: sessions.id,
        createdAt: sessions.createdAt,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
        absoluteExpiresAt: sessions.absoluteExpiresAt,
        revokedAt: sessions.revokedAt,
      },
      user: {
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        platformRole: users.platformRole,
        status: users.status,
        emailVerifiedAt: users.emailVerifiedAt,
        createdAt: users.createdAt,
        deletedAt: users.deletedAt,
      },
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) {
    return { status: 'unknown' };
  }
  if (row.session.revokedAt) {
    return { status: 'revoked' };
  }
  if (now >= row.session.expiresAt || now >= row.session.absoluteExpiresAt) {
    return { status: 'expired' };
  }
  if (row.user.deletedAt || row.user.status !== 'active') {
    return { status: 'inactive_user' };
  }

  const memberships = await loadMemberships(db, row.user.id);
  const actor: Actor = {
    userId: row.user.id,
    platformRole: row.user.platformRole,
    memberships: memberships.map((membership) => ({
      organisationId: membership.organisationId,
      role: membership.role,
      status: membership.status,
    })),
  };

  if (now.getTime() - row.session.lastUsedAt.getTime() >= policy.renewAfterMs) {
    const renewedExpiry = new Date(
      Math.min(now.getTime() + policy.idleTimeoutMs, row.session.absoluteExpiresAt.getTime()),
    );
    await db
      .update(sessions)
      .set({ lastUsedAt: now, expiresAt: renewedExpiry })
      .where(and(eq(sessions.id, row.session.id), isNull(sessions.revokedAt)));
    row.session.lastUsedAt = now;
    row.session.expiresAt = renewedExpiry;
  }

  return {
    status: 'active',
    context: {
      session: toRecord(row.session),
      user: {
        id: row.user.id,
        email: row.user.email,
        displayName: row.user.displayName,
        platformRole: row.user.platformRole,
        status: row.user.status,
        emailVerifiedAt: row.user.emailVerifiedAt,
        createdAt: row.user.createdAt,
      },
      actor,
    },
  };
}

export async function revokeSession(
  db: AppDatabase,
  sessionId: string,
  reason: SessionRevokeReason,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: now, revokeReason: reason })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

export async function revokeAllSessions(
  db: AppDatabase,
  userId: string,
  reason: SessionRevokeReason,
  options: { exceptSessionId?: string; now?: Date } = {},
): Promise<number> {
  const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
  if (options.exceptSessionId) {
    conditions.push(ne(sessions.id, options.exceptSessionId));
  }

  const revoked = await db
    .update(sessions)
    .set({ revokedAt: options.now ?? new Date(), revokeReason: reason })
    .where(and(...conditions))
    .returning({ id: sessions.id });

  return revoked.length;
}

export type ActiveSessionSummary = {
  id: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  userAgent: string | null;
  isCurrent: boolean;
};

export async function listActiveSessions(
  db: AppDatabase,
  userId: string,
  options: { currentSessionId?: string; now?: Date } = {},
): Promise<ActiveSessionSummary[]> {
  const now = options.now ?? new Date();
  const rows = await db
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      userAgent: sessions.userAgent,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        gt(sessions.absoluteExpiresAt, now),
      ),
    )
    .orderBy(desc(sessions.lastUsedAt));

  return rows.map((row) => ({ ...row, isCurrent: row.id === options.currentSessionId }));
}

/** Revokes every session for a user and immediately issues a replacement. */
export async function rotateSession(
  db: AppDatabase,
  input: {
    userId: string;
    currentSessionId: string;
    reason: SessionRevokeReason;
    ipHash?: string | null;
    userAgent?: string | null;
    now?: Date;
  },
): Promise<CreatedSession> {
  const now = input.now ?? new Date();
  await revokeAllSessions(db, input.userId, input.reason, { now });
  return createSession(db, {
    userId: input.userId,
    ipHash: input.ipHash,
    userAgent: input.userAgent,
    now,
  });
}

/** Removes expired and revoked rows; safe to call opportunistically. */
export async function pruneSessions(db: AppDatabase, now: Date = new Date()): Promise<void> {
  await db.delete(sessions).where(sql`${sessions.expiresAt} < ${now.toISOString()}`);
}
