import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { resetEnvCache } from "@/modules/config/env";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { auditEvents, authSessions } from "@/modules/database/schema";
import {
  assertMfaSatisfied,
  confirmEnrolment,
  mfaEnforcement,
  requireStepUp,
  startEnrolment,
  verifySecondFactor,
} from "@/modules/security/mfa";
import { generateTotp } from "@/modules/security/totp";

import { makeUser, truncateRegistry } from "./registry-helpers";

const KEY = Buffer.alloc(32, 3).toString("base64");
const env = process.env as Record<string, string | undefined>;

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

async function enrolledActor(email: string): Promise<{ actor: Actor; secret: string }> {
  const userId = await makeUser(email);
  const [session] = await getDatabase()
    .insert(authSessions)
    .values({ userId, expiresAt: new Date(Date.now() + 3_600_000) })
    .returning({ id: authSessions.id });
  const actor: Actor = {
    userId,
    email,
    displayName: null,
    status: "active",
    emailVerified: true,
    sessionId: session!.id,
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  };
  const { secret } = await startEnrolment(getDatabase(), actor);
  await confirmEnrolment(getDatabase(), actor, generateTotp(secret));
  return { actor, secret };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  delete process.env.MFA_ENCRYPTION_KEY;
  delete process.env.MFA_ENFORCEMENT;
  delete process.env.MFA_ALLOW_UNENROLLED_PRIVILEGED;
  delete env.NODE_ENV;
  resetEnvCache();
});

afterEach(() => {
  delete process.env.MFA_ENCRYPTION_KEY;
  delete process.env.MFA_ENFORCEMENT;
  delete process.env.MFA_ALLOW_UNENROLLED_PRIVILEGED;
  delete env.NODE_ENV;
  resetEnvCache();
});

describe("TOTP replay protection", () => {
  it("refuses the code that was already used at enrolment", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const userId = await makeUser("replay@example.com");
    const [session] = await getDatabase()
      .insert(authSessions)
      .values({ userId, expiresAt: new Date(Date.now() + 3_600_000) })
      .returning({ id: authSessions.id });
    const actor: Actor = {
      userId,
      email: "replay@example.com",
      displayName: null,
      status: "active",
      emailVerified: true,
      sessionId: session!.id,
      sessionExpiresAt: new Date(Date.now() + 3_600_000),
    };
    const { secret } = await startEnrolment(getDatabase(), actor);
    const code = generateTotp(secret);
    await confirmEnrolment(getDatabase(), actor, code);

    const error = await expectCode(
      verifySecondFactor(getDatabase(), actor, code),
      "FORBIDDEN",
    );
    expect(error.details).toMatchObject({ reason: "TOTP_REPLAY" });

    const events = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, userId));
    expect(events.map((event) => event.eventType)).toContain("mfa.replay_rejected");
  });

  it("accepts the next step and lets only one of two concurrent uses win", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const { actor, secret } = await enrolledActor("concurrent-mfa@example.com");
    const next = generateTotp(secret, Date.now() + 30_000);

    const results = await Promise.allSettled([
      verifySecondFactor(getDatabase(), actor, next),
      verifySecondFactor(getDatabase(), actor, next),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  });
});

describe("step-up", () => {
  it("requires a fresh verification once the window has passed", async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY;
    resetEnvCache();
    const { actor } = await enrolledActor("stepup@example.com");

    await expect(requireStepUp(getDatabase(), actor)).resolves.toBeUndefined();

    await getDatabase()
      .update(authSessions)
      .set({ mfaVerifiedAt: new Date(Date.now() - 3_600_000) })
      .where(eq(authSessions.id, actor.sessionId));

    const error = await expectCode(requireStepUp(getDatabase(), actor), "FORBIDDEN");
    expect(error.details).toMatchObject({ reason: "STEP_UP_REQUIRED" });
  });

  it("is a no-op when no second factor is configured", async () => {
    const userId = await makeUser("nostepup@example.com");
    const [session] = await getDatabase()
      .insert(authSessions)
      .values({ userId, expiresAt: new Date(Date.now() + 3_600_000) })
      .returning({ id: authSessions.id });
    const actor: Actor = {
      userId,
      email: "nostepup@example.com",
      displayName: null,
      status: "active",
      emailVerified: true,
      sessionId: session!.id,
      sessionExpiresAt: new Date(Date.now() + 3_600_000),
    };
    await expect(requireStepUp(getDatabase(), actor)).resolves.toBeUndefined();
  });
});

describe("production enforcement policy", () => {
  it("defaults to required in production", () => {
    env.NODE_ENV = "production";
    resetEnvCache();
    expect(mfaEnforcement()).toBe("required");
  });

  it("honours an explicit optional setting", () => {
    env.NODE_ENV = "production";
    process.env.MFA_ENFORCEMENT = "optional";
    resetEnvCache();
    expect(mfaEnforcement()).toBe("optional");
  });

  it("stays optional outside production", () => {
    env.NODE_ENV = "test";
    resetEnvCache();
    expect(mfaEnforcement()).toBe("optional");
  });

  it("lets the escape hatch keep a keyless deployment operable", async () => {
    env.NODE_ENV = "production";
    process.env.MFA_ALLOW_UNENROLLED_PRIVILEGED = "true";
    resetEnvCache();
    const userId = await makeUser("hatch@example.com");
    const [session] = await getDatabase()
      .insert(authSessions)
      .values({ userId, expiresAt: new Date(Date.now() + 3_600_000) })
      .returning({ id: authSessions.id });
    const actor: Actor = {
      userId,
      email: "hatch@example.com",
      displayName: null,
      status: "active",
      emailVerified: true,
      sessionId: session!.id,
      sessionExpiresAt: new Date(Date.now() + 3_600_000),
    };

    await expect(assertMfaSatisfied(getDatabase(), actor)).resolves.toBeUndefined();

    delete process.env.MFA_ALLOW_UNENROLLED_PRIVILEGED;
    resetEnvCache();
    await expectCode(assertMfaSatisfied(getDatabase(), actor), "CONFIGURATION_ERROR");
  });
});
