import "server-only";

import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { getEnv } from "@/modules/config/env";
import type { Database } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { authCredentials, users } from "@/modules/database/schema";
import { withTransaction } from "@/modules/database/transactions";

import {
  getEmailTransportState,
  isAuthEmailConfigured,
  passwordResetMessage,
  sendAuthEmail,
  verificationMessage,
} from "./email";
import {
  hashPassword,
  spendDummyVerification,
  validatePasswordPolicy,
  verifyPassword,
} from "./password";
import {
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
  SESSION_ABSOLUTE_MS,
  TOKEN_TTL_MS,
  isAccountUsable,
  isEmailVerified,
} from "./policy";
import {
  clearFailedLogins,
  consumeToken,
  findAccountByEmail,
  findAccountById,
  insertSession,
  issueToken,
  markEmailVerified,
  registerFailedLogin,
  revokeSession,
  revokeSessionsForUser,
  updateCredentialPassword,
  type SessionRow,
} from "./store";
import { generateToken, hashIdentifier, hashToken, isWellFormedToken } from "./tokens";
import type { RegisterInput } from "./validation";

const log = createLogger({ module: "auth" });

export interface AuthRequestContext {
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
  readonly now?: Date | undefined;
}

function appUrl(): string {
  return (getEnv("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "");
}

function clientMeta(ctx: AuthRequestContext): {
  ipHash: string | null;
  userAgent: string | null;
} {
  const userAgent = ctx.userAgent?.slice(0, 255) ?? null;
  return { ipHash: hashIdentifier(ctx.ip), userAgent };
}

async function audit(
  db: Database,
  input: {
    eventType: string;
    userId?: string | null;
    actorType?: "user" | "system" | "automation";
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await recordAuditEvent(db, {
      eventType: input.eventType,
      entityType: "user",
      entityId: input.userId ?? null,
      entityRef: input.userId ? null : "anonymous",
      actorType: input.actorType ?? "user",
      actorUserId: input.userId ?? null,
      ...(input.metadata ? { metadata: input.metadata } : {}),
    });
  } catch (error) {
    // Audit failures must not break authentication, but they must be visible.
    log.error("Security audit event failed", { eventType: input.eventType, error });
  }
}

export type RegisterOutcome =
  | { readonly status: "created"; readonly delivered: boolean }
  | { readonly status: "existing" };

/**
 * Creates an account only when a verification email can actually be sent.
 * The response for an existing address is identical to a new one, so the
 * endpoint does not disclose which addresses are registered.
 */
export async function registerAccount(
  db: Database,
  input: RegisterInput,
  ctx: AuthRequestContext = {},
): Promise<RegisterOutcome> {
  const now = ctx.now ?? new Date();

  if (!isAuthEmailConfigured()) {
    throw new AppError(
      "Account creation is unavailable because email delivery is not configured in this build. Nothing was created.",
      { code: "NOT_CONFIGURED" },
    );
  }

  const policyProblem = validatePasswordPolicy(input.password, {
    email: input.email,
    displayName: input.displayName,
  });
  if (policyProblem) {
    throw new AppError(policyProblem, { code: "BAD_REQUEST" });
  }

  const existing = await findAccountByEmail(db, input.email);
  if (existing) return { status: "existing" };

  const passwordHash = await hashPassword(input.password);

  let userId: string;
  try {
    userId = await withTransaction(db, async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          email: input.email,
          emailNormalized: input.email,
          displayName: input.displayName ?? null,
        })
        .returning({ id: users.id });
      if (!created) throw new Error("User insert returned no row.");
      await tx
        .insert(authCredentials)
        .values({ userId: created.id, passwordHash, passwordUpdatedAt: now });
      return created.id;
    });
  } catch (error) {
    // A concurrent registration for the same address loses the unique index
    // race; treat it exactly like an existing account.
    if (postgresErrorCode(error) === "23505") return { status: "existing" };
    throw error;
  }

  const delivered = await sendVerificationEmail(db, userId, input.email, ctx);

  await audit(db, {
    eventType: "auth.registered",
    userId,
    metadata: {
      verificationEmailDelivered: delivered,
      emailVerified: false,
      ageConfirmed: input.ageConfirmed,
    },
  });

  return { status: "created", delivered };
}

async function sendVerificationEmail(
  db: Database,
  userId: string,
  email: string,
  ctx: AuthRequestContext,
): Promise<boolean> {
  const now = ctx.now ?? new Date();
  const { token, hash } = generateToken();
  await issueToken(db, {
    userId,
    purpose: "email_verification",
    tokenHash: hash,
    expiresAt: new Date(now.getTime() + TOKEN_TTL_MS.email_verification),
    ipHash: hashIdentifier(ctx.ip),
    now,
  });

  try {
    const result = await sendAuthEmail(
      { ...verificationMessage(appUrl(), token), to: email },
      { db, purpose: "email_verification", idempotencyKey: `verify:${hash}` },
    );
    if (!result.delivered) {
      await audit(db, { eventType: "auth.verification_email_unavailable", userId });
    }
    return result.delivered;
  } catch (error) {
    log.error("Verification email failed to send", { userId, error });
    await audit(db, { eventType: "auth.verification_email_failed", userId });
    return false;
  }
}

/** Confirms an email address from a single-use token. */
export async function verifyEmailToken(
  db: Database,
  token: string,
  ctx: AuthRequestContext = {},
): Promise<void> {
  const now = ctx.now ?? new Date();
  if (!isWellFormedToken(token)) {
    throw new AppError("This verification link is invalid or has expired.", {
      code: "BAD_REQUEST",
    });
  }

  const userId = await consumeToken(db, {
    tokenHash: hashToken(token),
    purpose: "email_verification",
    now,
  });
  if (!userId) {
    throw new AppError("This verification link is invalid or has expired.", {
      code: "BAD_REQUEST",
    });
  }

  await markEmailVerified(db, userId, now);
  await audit(db, { eventType: "auth.email_verified", userId });
}

/**
 * Resends a verification message. Always returns without revealing whether the
 * address exists; the caller must not branch its response on this outcome.
 */
export async function resendVerificationEmail(
  db: Database,
  email: string,
  ctx: AuthRequestContext = {},
): Promise<void> {
  if (!isAuthEmailConfigured()) {
    throw new AppError(
      "Email delivery is not configured in this build, so no verification message can be sent.",
      { code: "NOT_CONFIGURED" },
    );
  }
  const account = await findAccountByEmail(db, email);
  if (!account || account.emailVerifiedAt !== null) return;
  if (!isAccountUsable(account)) return;

  await sendVerificationEmail(db, account.userId, account.email, ctx);
  await audit(db, { eventType: "auth.verification_resent", userId: account.userId });
}

/** Starts a password reset. The response never depends on account existence. */
export async function requestPasswordReset(
  db: Database,
  email: string,
  ctx: AuthRequestContext = {},
): Promise<void> {
  if (!isAuthEmailConfigured()) {
    throw new AppError(
      "Email delivery is not configured in this build, so no recovery message can be sent.",
      { code: "NOT_CONFIGURED" },
    );
  }
  const now = ctx.now ?? new Date();
  const account = await findAccountByEmail(db, email);
  if (!account || !isAccountUsable(account)) return;

  const { token, hash } = generateToken();
  await issueToken(db, {
    userId: account.userId,
    purpose: "password_reset",
    tokenHash: hash,
    expiresAt: new Date(now.getTime() + TOKEN_TTL_MS.password_reset),
    ipHash: hashIdentifier(ctx.ip),
    now,
  });

  try {
    const result = await sendAuthEmail(
      { ...passwordResetMessage(appUrl(), token), to: account.email },
      { db, purpose: "password_reset", idempotencyKey: `reset:${hash}` },
    );
    if (!result.delivered) {
      await audit(db, {
        eventType: "auth.password_reset_email_unavailable",
        userId: account.userId,
      });
      return;
    }
  } catch (error) {
    log.error("Password reset email failed to send", { userId: account.userId, error });
    await audit(db, {
      eventType: "auth.password_reset_email_failed",
      userId: account.userId,
    });
    return;
  }

  await audit(db, { eventType: "auth.password_reset_requested", userId: account.userId });
}

/** Replaces a password from a single-use token and revokes every session. */
export async function resetPasswordWithToken(
  db: Database,
  token: string,
  newPassword: string,
  ctx: AuthRequestContext = {},
): Promise<void> {
  const now = ctx.now ?? new Date();
  if (!isWellFormedToken(token)) {
    throw new AppError("This reset link is invalid or has expired.", {
      code: "BAD_REQUEST",
    });
  }

  const userId = await consumeToken(db, {
    tokenHash: hashToken(token),
    purpose: "password_reset",
    now,
  });
  if (!userId) {
    throw new AppError("This reset link is invalid or has expired.", {
      code: "BAD_REQUEST",
    });
  }

  const account = await findAccountById(db, userId);
  if (!account) {
    throw new AppError("This reset link is invalid or has expired.", {
      code: "BAD_REQUEST",
    });
  }

  const policyProblem = validatePasswordPolicy(newPassword, { email: account.email });
  if (policyProblem) {
    // The token stays consumed: a failed policy check must not leave a live
    // recovery link behind for a second attempt.
    throw new AppError(policyProblem, { code: "BAD_REQUEST" });
  }

  const passwordHash = await hashPassword(newPassword);
  await updateCredentialPassword(db, userId, passwordHash, now);
  const revoked = await revokeSessionsForUser(db, userId, "password_reset", now);

  await audit(db, {
    eventType: "auth.password_reset",
    userId,
    metadata: { revokedSessions: revoked },
  });
}

export type LoginFailureCode =
  "invalid_credentials" | "email_not_verified" | "account_unavailable";

export type LoginOutcome =
  | { readonly ok: true; readonly userId: string }
  | { readonly ok: false; readonly code: LoginFailureCode };

/**
 * Verifies an email and password. Every failure that could disclose account
 * existence returns the same code; `email_not_verified` is only reachable
 * after the correct password was supplied.
 */
export async function authenticateWithPassword(
  db: Database,
  input: { email: string; password: string },
  ctx: AuthRequestContext = {},
): Promise<LoginOutcome> {
  const now = ctx.now ?? new Date();
  const account = await findAccountByEmail(db, input.email);

  if (!account) {
    await spendDummyVerification(input.password);
    return { ok: false, code: "invalid_credentials" };
  }

  if (account.lockedUntil && account.lockedUntil > now) {
    await spendDummyVerification(input.password);
    return { ok: false, code: "invalid_credentials" };
  }

  const passwordMatches = await verifyPassword(account.passwordHash, input.password);
  if (!passwordMatches) {
    await registerFailedLogin(db, account.userId, now, LOGIN_MAX_FAILURES, LOGIN_LOCK_MS);
    await audit(db, { eventType: "auth.login_failed", userId: account.userId });
    return { ok: false, code: "invalid_credentials" };
  }

  await clearFailedLogins(db, account.userId);

  if (!isAccountUsable(account)) {
    await audit(db, { eventType: "auth.login_blocked", userId: account.userId });
    return { ok: false, code: "account_unavailable" };
  }

  if (!isEmailVerified(account)) {
    return { ok: false, code: "email_not_verified" };
  }

  return { ok: true, userId: account.userId };
}

/** Creates a revocable server-side session row for an authenticated user. */
export async function startSession(
  db: Database,
  userId: string,
  ctx: AuthRequestContext = {},
): Promise<SessionRow> {
  const now = ctx.now ?? new Date();
  const { ipHash, userAgent } = clientMeta(ctx);
  const session = await insertSession(db, {
    userId,
    userAgent,
    ipHash,
    now,
    expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_MS),
  });
  await audit(db, {
    eventType: "auth.login",
    userId,
    metadata: { sessionId: session.id },
  });
  return session;
}

/** Revokes one session. Idempotent: a repeated logout is not an error. */
export async function endSession(
  db: Database,
  sessionId: string,
  userId: string,
  reason: string,
  ctx: AuthRequestContext = {},
): Promise<void> {
  const now = ctx.now ?? new Date();
  await revokeSession(db, sessionId, reason, now);
  await audit(db, { eventType: "auth.logout", userId, metadata: { sessionId, reason } });
}

/** Revokes every active session for a user, for security-sensitive changes. */
export async function revokeAllSessions(
  db: Database,
  userId: string,
  reason: string,
  ctx: AuthRequestContext = {},
): Promise<number> {
  const revoked = await revokeSessionsForUser(db, userId, reason, ctx.now ?? new Date());
  if (revoked > 0) {
    await audit(db, {
      eventType: "auth.sessions_revoked",
      userId,
      metadata: { revoked, reason },
    });
  }
  return revoked;
}

export function emailTransportState(): string {
  return getEmailTransportState();
}
