import "server-only";

import { and, eq, isNull, lt, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { authSessions, mfaRecoveryCodes, userMfa } from "@/modules/database/schema";
import { getBooleanEnv, getEnv, getIntegerEnv, isProduction } from "@/modules/config/env";

import { isMfaConfigured, openSecret, sealSecret } from "./secrets";
import { generateTotpSecret, totpUri, verifyTotpStep } from "./totp";

/**
 * Second factor for privileged accounts.
 *
 * Enrolment is opt-in per account; enforcement is a deployment switch. A
 * session is only "second-factor satisfied" after a code was verified for that
 * session, so a stolen cookie cannot inherit a previous verification.
 */

export const RECOVERY_CODE_COUNT = 10;

export type MfaEnforcement = "optional" | "required";

/** Set only for the migration window, never as a steady state. */
export function mfaEscapeHatchOpen(): boolean {
  return getBooleanEnv("MFA_ALLOW_UNENROLLED_PRIVILEGED", false);
}

/**
 * Enforcement policy.
 *
 * Production requires a second factor for privileged access by default. An
 * explicit MFA_ENFORCEMENT wins; the escape hatch exists so a deployment
 * without an encryption key can still be operated while it is being fixed, and
 * it is reported as a degraded readiness state rather than silently allowed.
 */
export function mfaEnforcement(): MfaEnforcement {
  const explicit = getEnv("MFA_ENFORCEMENT");
  if (explicit === "required") return "required";
  if (explicit === "optional") return "optional";
  if (isProduction() && !mfaEscapeHatchOpen()) return "required";
  return "optional";
}

export function stepUpMaxAgeSeconds(): number {
  return getIntegerEnv("MFA_STEP_UP_MAX_AGE_SECONDS", 600);
}

export interface MfaStatus {
  readonly configured: boolean;
  readonly enforcement: MfaEnforcement;
  readonly enrolled: boolean;
  readonly confirmed: boolean;
  readonly sessionVerified: boolean;
  readonly verifiedAt: string | null;
  readonly recoveryCodesRemaining: number;
}

export async function getMfaStatus(db: Database, actor: Actor): Promise<MfaStatus> {
  const [row] = await db.select().from(userMfa).where(eq(userMfa.userId, actor.userId));
  const remaining = await countRecoveryCodes(db, actor.userId);
  const verifiedAt = await sessionVerifiedAt(db, actor.sessionId);
  return {
    configured: isMfaConfigured(),
    enforcement: mfaEnforcement(),
    enrolled: Boolean(row),
    confirmed: Boolean(row?.confirmedAt),
    sessionVerified: verifiedAt !== null,
    verifiedAt: verifiedAt?.toISOString() ?? null,
    recoveryCodesRemaining: remaining,
  };
}

async function countRecoveryCodes(db: Database, userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(mfaRecoveryCodes)
    .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
  return row?.count ?? 0;
}

async function sessionVerifiedAt(db: Database, sessionId: string): Promise<Date | null> {
  const [row] = await db
    .select({ verifiedAt: authSessions.mfaVerifiedAt })
    .from(authSessions)
    .where(eq(authSessions.id, sessionId));
  return row?.verifiedAt ?? null;
}

async function loadSecret(row: {
  readonly secretCiphertext: string;
  readonly secretIv: string;
  readonly secretTag: string;
}): Promise<string> {
  return openSecret({
    ciphertext: row.secretCiphertext,
    iv: row.secretIv,
    tag: row.secretTag,
  });
}

export interface EnrolmentStart {
  readonly secret: string;
  readonly uri: string;
}

/**
 * Starts (or restarts) enrolment. The secret is returned exactly once, here;
 * no read endpoint ever returns it again.
 */
export async function startEnrolment(
  db: Database,
  actor: Actor,
): Promise<EnrolmentStart> {
  if (!isMfaConfigured()) {
    throw new AppError(
      "MFA is not configured on this deployment. Ask an operator to set MFA_ENCRYPTION_KEY.",
      { code: "NOT_CONFIGURED" },
    );
  }
  const [existing] = await db
    .select()
    .from(userMfa)
    .where(eq(userMfa.userId, actor.userId));
  if (existing?.confirmedAt) {
    throw new AppError("MFA is already enabled. Disable it before enrolling again.", {
      code: "CONFLICT",
    });
  }

  const secret = generateTotpSecret();
  const sealed = sealSecret(secret);
  await db
    .insert(userMfa)
    .values({
      userId: actor.userId,
      secretCiphertext: sealed.ciphertext,
      secretIv: sealed.iv,
      secretTag: sealed.tag,
    })
    .onConflictDoUpdate({
      target: userMfa.userId,
      set: {
        secretCiphertext: sealed.ciphertext,
        secretIv: sealed.iv,
        secretTag: sealed.tag,
        confirmedAt: null,
        updatedAt: new Date(),
      },
    });

  await recordAuditEvent(db, {
    eventType: "mfa.enrolment_started",
    entityType: "user",
    entityId: actor.userId,
    actorType: "user",
    actorUserId: actor.userId,
  });

  return { secret, uri: totpUri({ secret, accountName: actor.email }) };
}

export interface EnrolmentConfirmation {
  readonly recoveryCodes: readonly string[];
}

export async function confirmEnrolment(
  db: Database,
  actor: Actor,
  code: string,
): Promise<EnrolmentConfirmation> {
  const [row] = await db.select().from(userMfa).where(eq(userMfa.userId, actor.userId));
  if (!row) {
    throw new AppError("Start enrolment before confirming it.", { code: "CONFLICT" });
  }
  if (row.confirmedAt) {
    throw new AppError("MFA is already enabled.", { code: "CONFLICT" });
  }
  const secret = await loadSecret(row);
  const step = verifyTotpStep(secret, code);
  if (step === null) {
    await recordAuditEvent(db, {
      eventType: "mfa.enrolment_failed",
      entityType: "user",
      entityId: actor.userId,
      actorType: "user",
      actorUserId: actor.userId,
      result: "failure",
    });
    throw new AppError("That code is not valid.", { code: "FORBIDDEN" });
  }

  const now = new Date();
  await db
    .update(userMfa)
    .set({ confirmedAt: now, lastVerifiedAt: now, lastTotpStep: step, updatedAt: now })
    .where(eq(userMfa.userId, actor.userId));

  const codes = await replaceRecoveryCodes(db, actor.userId);
  await db
    .update(authSessions)
    .set({ mfaVerifiedAt: now })
    .where(eq(authSessions.id, actor.sessionId));

  await recordAuditEvent(db, {
    eventType: "mfa.enrolled",
    entityType: "user",
    entityId: actor.userId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { recoveryCodesIssued: codes.length },
  });

  return { recoveryCodes: codes };
}

function formatRecoveryCode(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

async function replaceRecoveryCodes(
  db: Database,
  userId: string,
): Promise<readonly string[]> {
  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, formatRecoveryCode);
  const rows = await Promise.all(
    codes.map(async (code) => ({ userId, codeHash: await hashPassword(code) })),
  );
  await db.insert(mfaRecoveryCodes).values(rows);
  return codes;
}

async function markSessionVerified(db: Database, sessionId: string): Promise<void> {
  await db
    .update(authSessions)
    .set({ mfaVerifiedAt: new Date() })
    .where(eq(authSessions.id, sessionId));
}

/** Verifies a TOTP code for the current session. */
export async function verifySecondFactor(
  db: Database,
  actor: Actor,
  code: string,
): Promise<void> {
  const [row] = await db.select().from(userMfa).where(eq(userMfa.userId, actor.userId));
  if (!row?.confirmedAt) {
    throw new AppError("MFA is not enabled for this account.", { code: "CONFLICT" });
  }
  const secret = await loadSecret(row);
  const step = verifyTotpStep(secret, code);
  if (step === null) {
    await recordAuditEvent(db, {
      eventType: "mfa.verification_failed",
      entityType: "user",
      entityId: actor.userId,
      actorType: "user",
      actorUserId: actor.userId,
      result: "failure",
    });
    throw new AppError("That code is not valid.", { code: "FORBIDDEN" });
  }

  const now = new Date();
  // The step must advance. Doing it in the UPDATE means two concurrent
  // verifications of the same code cannot both win.
  const [advanced] = await db
    .update(userMfa)
    .set({ lastVerifiedAt: now, lastTotpStep: step, updatedAt: now })
    .where(and(eq(userMfa.userId, actor.userId), lt(userMfa.lastTotpStep, step)))
    .returning({ userId: userMfa.userId });
  if (!advanced) {
    await recordAuditEvent(db, {
      eventType: "mfa.replay_rejected",
      entityType: "user",
      entityId: actor.userId,
      actorType: "user",
      actorUserId: actor.userId,
      result: "failure",
    });
    throw new AppError("That code has already been used. Wait for the next one.", {
      code: "FORBIDDEN",
      details: { reason: "TOTP_REPLAY" },
    });
  }
  await markSessionVerified(db, actor.sessionId);
  await recordAuditEvent(db, {
    eventType: "mfa.verified",
    entityType: "user",
    entityId: actor.userId,
    actorType: "user",
    actorUserId: actor.userId,
  });
}

export interface RecoveryResult {
  readonly remaining: number;
}

/** Single-use recovery code, verified against the stored hash. */
export async function useRecoveryCode(
  db: Database,
  actor: Actor,
  code: string,
): Promise<RecoveryResult> {
  const normalised = code.trim().toLowerCase();
  if (!/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(normalised)) {
    throw new AppError("That recovery code is not valid.", { code: "FORBIDDEN" });
  }
  const rows: { id: string; codeHash: string }[] = await db
    .select()
    .from(mfaRecoveryCodes)
    .where(
      and(eq(mfaRecoveryCodes.userId, actor.userId), isNull(mfaRecoveryCodes.usedAt)),
    );

  for (const row of rows) {
    if (await verifyPassword(row.codeHash, normalised)) {
      const now = new Date();
      const [updated] = await db
        .update(mfaRecoveryCodes)
        .set({ usedAt: now })
        .where(and(eq(mfaRecoveryCodes.id, row.id), isNull(mfaRecoveryCodes.usedAt)))
        .returning({ id: mfaRecoveryCodes.id });
      if (!updated) break;
      await markSessionVerified(db, actor.sessionId);
      await recordAuditEvent(db, {
        eventType: "mfa.recovery_used",
        entityType: "user",
        entityId: actor.userId,
        actorType: "user",
        actorUserId: actor.userId,
        metadata: { remaining: await countRecoveryCodes(db, actor.userId) },
      });
      return { remaining: await countRecoveryCodes(db, actor.userId) };
    }
  }

  await recordAuditEvent(db, {
    eventType: "mfa.recovery_failed",
    entityType: "user",
    entityId: actor.userId,
    actorType: "user",
    actorUserId: actor.userId,
    result: "failure",
  });
  throw new AppError("That recovery code is not valid.", { code: "FORBIDDEN" });
}

/** Disabling needs a current code, so a hijacked session cannot remove MFA. */
export async function disableMfa(
  db: Database,
  actor: Actor,
  code: string,
): Promise<void> {
  const [row] = await db.select().from(userMfa).where(eq(userMfa.userId, actor.userId));
  if (!row?.confirmedAt) {
    throw new AppError("MFA is not enabled for this account.", { code: "CONFLICT" });
  }
  const secret = await loadSecret(row);
  const step = verifyTotpStep(secret, code);
  if (step === null || step <= row.lastTotpStep) {
    await recordAuditEvent(db, {
      eventType: "mfa.disable_failed",
      entityType: "user",
      entityId: actor.userId,
      actorType: "user",
      actorUserId: actor.userId,
      result: "failure",
    });
    throw new AppError("That code is not valid.", { code: "FORBIDDEN" });
  }
  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, actor.userId));
  await db.delete(userMfa).where(eq(userMfa.userId, actor.userId));
  await db
    .update(authSessions)
    .set({ mfaVerifiedAt: null })
    .where(eq(authSessions.userId, actor.userId));
  await recordAuditEvent(db, {
    eventType: "mfa.disabled",
    entityType: "user",
    entityId: actor.userId,
    actorType: "user",
    actorUserId: actor.userId,
  });
}

/**
 * Enforcement point for privileged routes. When enforcement is `required`,
 * a reviewer must have confirmed MFA and verified it for this session.
 */
export async function assertMfaSatisfied(db: Database, actor: Actor): Promise<void> {
  if (mfaEnforcement() !== "required") return;
  if (!isMfaConfigured()) {
    if (mfaEscapeHatchOpen()) return;
    throw new AppError(
      "MFA enforcement is on but MFA_ENCRYPTION_KEY is missing. Privileged access is refused.",
      { code: "CONFIGURATION_ERROR" },
    );
  }
  const status = await getMfaStatus(db, actor);
  if (!status.confirmed) {
    throw new AppError("Enrol a second factor before using administrative tools.", {
      code: "FORBIDDEN",
      details: { reason: "MFA_ENROLMENT_REQUIRED" },
    });
  }
  if (!status.sessionVerified) {
    throw new AppError("Verify your second factor to continue.", {
      code: "FORBIDDEN",
      details: { reason: "MFA_VERIFICATION_REQUIRED" },
    });
  }
}

/**
 * Step-up check for actions that cannot be undone by the same person.
 *
 * The window is measured from the last verified second factor for this
 * session, so a long-lived session must prove possession again before
 * publishing, withdrawing or changing commercial terms. When no second factor
 * is enrolled there is nothing to step up with: the enrolment requirement in
 * `assertMfaSatisfied` is the control, and readiness reports the gap.
 */
export async function requireStepUp(db: Database, actor: Actor): Promise<void> {
  if (!isMfaConfigured()) return;
  const status = await getMfaStatus(db, actor);
  if (!status.confirmed) return;
  if (!status.verifiedAt) {
    throw new AppError("Verify your second factor to continue.", {
      code: "FORBIDDEN",
      details: { reason: "MFA_VERIFICATION_REQUIRED" },
    });
  }
  const ageSeconds = (Date.now() - Date.parse(status.verifiedAt)) / 1000;
  if (ageSeconds > stepUpMaxAgeSeconds()) {
    await recordAuditEvent(db, {
      eventType: "mfa.step_up_required",
      entityType: "user",
      entityId: actor.userId,
      actorType: "user",
      actorUserId: actor.userId,
      result: "failure",
    });
    throw new AppError("Confirm your second factor again before this action.", {
      code: "FORBIDDEN",
      details: { reason: "STEP_UP_REQUIRED", maxAgeSeconds: stepUpMaxAgeSeconds() },
    });
  }
}
