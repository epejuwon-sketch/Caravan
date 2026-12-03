import "server-only";

import { and, eq, gt, isNull, sql } from "drizzle-orm";

import type { Database } from "@/modules/database/client";
import type { Transaction } from "@/modules/database/transactions";
import {
  authCredentials,
  authSessions,
  authTokens,
  users,
  type AuthTokenPurpose,
  type UserStatus,
} from "@/modules/database/schema";

/**
 * Authentication persistence.
 *
 * These functions are the only place that reads `auth_credentials` and
 * `auth_tokens`. Domain code must never select those tables, so a password
 * hash or token digest cannot leak into a profile response.
 */

export type Executor = Database | Transaction;

export interface AuthAccount {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: UserStatus;
  readonly emailVerifiedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly passwordHash: string;
  readonly failedAttempts: number;
  readonly lockedUntil: Date | null;
}

export async function findAccountByEmail(
  db: Executor,
  emailNormalized: string,
): Promise<AuthAccount | null> {
  const [row] = await db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
      passwordHash: authCredentials.passwordHash,
      failedAttempts: authCredentials.failedAttempts,
      lockedUntil: authCredentials.lockedUntil,
    })
    .from(users)
    .innerJoin(authCredentials, eq(authCredentials.userId, users.id))
    .where(eq(users.emailNormalized, emailNormalized))
    .limit(1);
  return row ?? null;
}

export async function findAccountById(
  db: Executor,
  userId: string,
): Promise<AuthAccount | null> {
  const [row] = await db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
      passwordHash: authCredentials.passwordHash,
      failedAttempts: authCredentials.failedAttempts,
      lockedUntil: authCredentials.lockedUntil,
    })
    .from(users)
    .innerJoin(authCredentials, eq(authCredentials.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

export async function registerFailedLogin(
  db: Executor,
  userId: string,
  now: Date,
  maxFailures: number,
  lockMs: number,
): Promise<void> {
  const lockUntil = new Date(now.getTime() + lockMs).toISOString();
  await db
    .update(authCredentials)
    .set({
      failedAttempts: sql`case when ${authCredentials.failedAttempts} + 1 >= ${maxFailures} then 0 else ${authCredentials.failedAttempts} + 1 end`,
      lockedUntil: sql`case when ${authCredentials.failedAttempts} + 1 >= ${maxFailures} then ${lockUntil}::timestamptz else ${authCredentials.lockedUntil} end`,
      updatedAt: now,
    })
    .where(eq(authCredentials.userId, userId));
}

export async function clearFailedLogins(db: Executor, userId: string): Promise<void> {
  await db
    .update(authCredentials)
    .set({ failedAttempts: 0, lockedUntil: null, updatedAt: new Date() })
    .where(eq(authCredentials.userId, userId));
}

export async function updateCredentialPassword(
  db: Executor,
  userId: string,
  passwordHash: string,
  now: Date,
): Promise<void> {
  await db
    .update(authCredentials)
    .set({
      passwordHash,
      passwordAlgorithm: "argon2id",
      passwordUpdatedAt: now,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: now,
    })
    .where(eq(authCredentials.userId, userId));
}

export interface SessionRow {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export async function insertSession(
  db: Executor,
  input: {
    userId: string;
    userAgent: string | null;
    ipHash: string | null;
    now: Date;
    expiresAt: Date;
  },
): Promise<SessionRow> {
  const [row] = await db
    .insert(authSessions)
    .values({
      userId: input.userId,
      userAgent: input.userAgent,
      ipHash: input.ipHash,
      createdAt: input.now,
      lastUsedAt: input.now,
      expiresAt: input.expiresAt,
    })
    .returning({
      id: authSessions.id,
      userId: authSessions.userId,
      createdAt: authSessions.createdAt,
      lastUsedAt: authSessions.lastUsedAt,
      expiresAt: authSessions.expiresAt,
      revokedAt: authSessions.revokedAt,
    });
  if (!row) throw new Error("Session insert returned no row.");
  return row;
}

export interface SessionWithAccount {
  readonly session: SessionRow;
  readonly account: {
    readonly userId: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly status: UserStatus;
    readonly emailVerifiedAt: Date | null;
    readonly deletedAt: Date | null;
  };
}

export async function findSessionWithAccount(
  db: Executor,
  sessionId: string,
): Promise<SessionWithAccount | null> {
  const [row] = await db
    .select({
      id: authSessions.id,
      userId: authSessions.userId,
      createdAt: authSessions.createdAt,
      lastUsedAt: authSessions.lastUsedAt,
      expiresAt: authSessions.expiresAt,
      revokedAt: authSessions.revokedAt,
      email: users.email,
      displayName: users.displayName,
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(eq(authSessions.id, sessionId))
    .limit(1);

  if (!row) return null;
  return {
    session: {
      id: row.id,
      userId: row.userId,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
    },
    account: {
      userId: row.userId,
      email: row.email,
      displayName: row.displayName,
      status: row.status,
      emailVerifiedAt: row.emailVerifiedAt,
      deletedAt: row.deletedAt,
    },
  };
}

export async function touchSession(
  db: Executor,
  sessionId: string,
  now: Date,
): Promise<void> {
  await db
    .update(authSessions)
    .set({ lastUsedAt: now })
    .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
}

export async function revokeSession(
  db: Executor,
  sessionId: string,
  reason: string,
  now: Date,
): Promise<void> {
  await db
    .update(authSessions)
    .set({ revokedAt: now, revokedReason: reason })
    .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
}

export async function revokeSessionsForUser(
  db: Executor,
  userId: string,
  reason: string,
  now: Date,
  exceptSessionId?: string,
): Promise<number> {
  const rows = await db
    .update(authSessions)
    .set({ revokedAt: now, revokedReason: reason })
    .where(
      and(
        eq(authSessions.userId, userId),
        isNull(authSessions.revokedAt),
        exceptSessionId ? sql`${authSessions.id} <> ${exceptSessionId}` : sql`true`,
      ),
    )
    .returning({ id: authSessions.id });
  return rows.length;
}

export interface IssueTokenInput {
  readonly userId: string;
  readonly purpose: AuthTokenPurpose;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly ipHash: string | null;
  readonly now: Date;
}

/** Supersedes any outstanding token of the same purpose before inserting. */
export async function issueToken(db: Database, input: IssueTokenInput): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(authTokens)
      .where(
        and(
          eq(authTokens.userId, input.userId),
          eq(authTokens.purpose, input.purpose),
          isNull(authTokens.consumedAt),
        ),
      );
    await tx.insert(authTokens).values({
      userId: input.userId,
      purpose: input.purpose,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      requestIpHash: input.ipHash,
      createdAt: input.now,
    });
  });
}

/** Atomically consumes a token; returns the owning user or null. */
export async function consumeToken(
  db: Executor,
  input: { tokenHash: string; purpose: AuthTokenPurpose; now: Date },
): Promise<string | null> {
  const [row] = await db
    .update(authTokens)
    .set({ consumedAt: input.now })
    .where(
      and(
        eq(authTokens.tokenHash, input.tokenHash),
        eq(authTokens.purpose, input.purpose),
        isNull(authTokens.consumedAt),
        gt(authTokens.expiresAt, input.now),
      ),
    )
    .returning({ userId: authTokens.userId });
  return row?.userId ?? null;
}

export async function markEmailVerified(
  db: Executor,
  userId: string,
  now: Date,
): Promise<void> {
  await db
    .update(users)
    .set({ emailVerifiedAt: now, updatedAt: now })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}
