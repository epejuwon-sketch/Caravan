import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { resetEnvCache } from "@/modules/config/env";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import {
  auditEvents,
  authSessions,
  mfaRecoveryCodes,
  userMfa,
} from "@/modules/database/schema";
import {
  assertMfaSatisfied,
  confirmEnrolment,
  disableMfa,
  getMfaStatus,
  startEnrolment,
  useRecoveryCode,
  verifySecondFactor,
} from "@/modules/security/mfa";
import { generateTotp } from "@/modules/security/totp";

import { makeUser, truncateRegistry } from "./registry-helpers";

const KEY = Buffer.alloc(32, 7).toString("base64");

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

async function actorWithSession(email: string): Promise<Actor> {
  const userId = await makeUser(email);
  const [session] = await getDatabase()
    .insert(authSessions)
    .values({
      userId,
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning({ id: authSessions.id });
  return {
    userId,
    email,
    displayName: null,
    status: "active",
    emailVerified: true,
    sessionId: session!.id,
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  delete process.env.MFA_ENCRYPTION_KEY;
  delete process.env.MFA_ENFORCEMENT;
  resetEnvCache();
});

afterEach(() => {
  delete process.env.MFA_ENCRYPTION_KEY;
  delete process.env.MFA_ENFORCEMENT;
  resetEnvCache();
});

describe("MFA", () => {
  it("refuses enrolment when no encryption key is configured", async () => {
    const actor = await actorWithSession("nokey@example.com");
    await expectCode(startEnrolment(getDatabase(), actor), "NOT_CONFIGURED");
  });

  it("stores only ciphertext and never returns the secret twice", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const actor = await actorWithSession("enrol@example.com");

    const { secret } = await startEnrolment(getDatabase(), actor);
    const [row] = await getDatabase()
      .select()
      .from(userMfa)
      .where(eq(userMfa.userId, actor.userId));
    expect(row).toBeTruthy();
    expect(row?.secretCiphertext).not.toContain(secret);
    expect(row?.confirmedAt).toBeNull();

    const status = await getMfaStatus(getDatabase(), actor);
    expect(status).toMatchObject({
      configured: true,
      enrolled: true,
      confirmed: false,
      sessionVerified: false,
      recoveryCodesRemaining: 0,
    });
  });

  it("confirms with a valid code, issues single-use recovery codes and verifies the session", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const actor = await actorWithSession("confirm@example.com");
    const { secret } = await startEnrolment(getDatabase(), actor);

    await expectCode(confirmEnrolment(getDatabase(), actor, "000000"), "FORBIDDEN");

    const { recoveryCodes } = await confirmEnrolment(
      getDatabase(),
      actor,
      generateTotp(secret),
    );
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);

    const stored = await getDatabase()
      .select()
      .from(mfaRecoveryCodes)
      .where(eq(mfaRecoveryCodes.userId, actor.userId));
    expect(stored).toHaveLength(10);
    for (const row of stored) {
      expect(row.codeHash.startsWith("$argon2")).toBe(true);
      expect(recoveryCodes).not.toContain(row.codeHash);
    }

    const status = await getMfaStatus(getDatabase(), actor);
    expect(status.confirmed).toBe(true);
    expect(status.sessionVerified).toBe(true);
    expect(status.recoveryCodesRemaining).toBe(10);
  });

  it("records failures without writing the secret to the audit trail", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const actor = await actorWithSession("audit@example.com");
    const { secret } = await startEnrolment(getDatabase(), actor);
    await confirmEnrolment(getDatabase(), actor, generateTotp(secret));

    await expectCode(verifySecondFactor(getDatabase(), actor, "111111"), "FORBIDDEN");

    const events = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, actor.userId));
    const types = events.map((event) => event.eventType);
    expect(types).toContain("mfa.verification_failed");
    expect(types).toContain("mfa.enrolled");
    for (const event of events) {
      expect(JSON.stringify(event.metadata)).not.toContain(secret);
    }
  });

  it("verifies a session and enforces the second factor when required", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const actor = await actorWithSession("enforce@example.com");
    const { secret } = await startEnrolment(getDatabase(), actor);

    process.env.MFA_ENFORCEMENT = "required";
    resetEnvCache();
    await expectCode(assertMfaSatisfied(getDatabase(), actor), "FORBIDDEN");

    await confirmEnrolment(getDatabase(), actor, generateTotp(secret));
    await expect(assertMfaSatisfied(getDatabase(), actor)).resolves.toBeUndefined();
  });

  it("refuses privileged access when enforcement is on but the key is missing", async () => {
    const actor = await actorWithSession("nokey2@example.com");
    process.env.MFA_ENFORCEMENT = "required";
    resetEnvCache();
    await expectCode(assertMfaSatisfied(getDatabase(), actor), "CONFIGURATION_ERROR");
  });

  it("consumes a recovery code once", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const actor = await actorWithSession("recovery@example.com");
    const { secret } = await startEnrolment(getDatabase(), actor);
    const { recoveryCodes } = await confirmEnrolment(
      getDatabase(),
      actor,
      generateTotp(secret),
    );

    const code = recoveryCodes[0]!;
    const result = await useRecoveryCode(getDatabase(), actor, code);
    expect(result.remaining).toBe(9);
    await expectCode(useRecoveryCode(getDatabase(), actor, code), "FORBIDDEN");
  });

  it("disables MFA only with a current code", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const actor = await actorWithSession("disable@example.com");
    const { secret } = await startEnrolment(getDatabase(), actor);
    await confirmEnrolment(getDatabase(), actor, generateTotp(secret));

    await expectCode(disableMfa(getDatabase(), actor, "222222"), "FORBIDDEN");
    // The code used at enrolment is spent; the next step is what a live user
    // would see after the window rolls over.
    await disableMfa(getDatabase(), actor, generateTotp(secret, Date.now() + 30_000));

    const rows = await getDatabase()
      .select()
      .from(userMfa)
      .where(eq(userMfa.userId, actor.userId));
    expect(rows).toHaveLength(0);
    const status = await getMfaStatus(getDatabase(), actor);
    expect(status.enrolled).toBe(false);
  });
});
