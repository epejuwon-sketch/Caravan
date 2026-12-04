import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  auditEvents,
  authSessions,
  authTokens,
  retentionRuns,
} from "@/modules/database/schema";
import { RETENTION_CATEGORIES } from "@/modules/retention/policy";
import { runRetention } from "@/modules/retention/service";

import { makeUser, truncateRegistry } from "./registry-helpers";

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

const NOW = new Date("2026-06-01T00:00:00.000Z");

async function seedAuthArtefacts(): Promise<{ userId: string }> {
  const userId = await makeUser("retention@example.com");
  await getDatabase()
    .insert(authTokens)
    .values([
      {
        userId,
        purpose: "email_verification",
        tokenHash: "a".repeat(64),
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: new Date("2026-01-02T00:00:00.000Z"),
      },
      {
        userId,
        purpose: "password_reset",
        tokenHash: "b".repeat(64),
        createdAt: new Date("2026-05-01T00:00:00.000Z"),
        expiresAt: new Date("2026-07-01T00:00:00.000Z"),
      },
    ]);
  await getDatabase()
    .insert(authSessions)
    .values([
      {
        userId,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: new Date("2026-01-08T00:00:00.000Z"),
      },
      {
        userId,
        createdAt: new Date("2026-05-01T00:00:00.000Z"),
        expiresAt: new Date("2026-07-01T00:00:00.000Z"),
      },
    ]);
  await recordAuditEvent(getDatabase(), {
    eventType: "retention.test_event",
    entityType: "user",
    entityId: userId,
  });
  return { userId };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  await getDatabase().execute("delete from retention_runs");
});

describe("retention", () => {
  it("reports eligible records without changing anything in dry-run mode", async () => {
    const { userId } = await seedAuthArtefacts();
    const result = await runRetention(getDatabase(), { now: NOW });

    expect(result.mode).toBe("dry_run");
    expect(result.status).toBe("succeeded");
    const tokens = result.outcomes.find((item) => item.id === "expired-auth-tokens");
    const sessions = result.outcomes.find((item) => item.id === "expired-auth-sessions");
    expect(tokens).toMatchObject({ eligible: 1, deleted: 0 });
    expect(sessions).toMatchObject({ eligible: 1, deleted: 0 });

    const remainingTokens = await getDatabase()
      .select()
      .from(authTokens)
      .where(eq(authTokens.userId, userId));
    expect(remainingTokens).toHaveLength(2);

    const runs = await getDatabase().select().from(retentionRuns);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ mode: "dry_run", status: "succeeded" });
  });

  it("deletes only expired authentication artefacts when applied", async () => {
    const { userId } = await seedAuthArtefacts();
    const first = await runRetention(getDatabase(), { mode: "apply", now: NOW });
    expect(first.status).toBe("succeeded");
    expect(
      first.outcomes.find((item) => item.id === "expired-auth-tokens")?.deleted,
    ).toBe(1);
    expect(
      first.outcomes.find((item) => item.id === "expired-auth-sessions")?.deleted,
    ).toBe(1);

    const tokens = await getDatabase()
      .select()
      .from(authTokens)
      .where(eq(authTokens.userId, userId));
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.expiresAt.getTime()).toBeGreaterThan(NOW.getTime());

    const sessions = await getDatabase()
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, userId));
    expect(sessions).toHaveLength(1);

    const second = await runRetention(getDatabase(), { mode: "apply", now: NOW });
    expect(
      second.outcomes.find((item) => item.id === "expired-auth-tokens")?.deleted,
    ).toBe(0);
    expect(
      second.outcomes.find((item) => item.id === "expired-auth-sessions")?.deleted,
    ).toBe(0);
  });

  it("never deletes audit, application or financial records", async () => {
    const { userId } = await seedAuthArtefacts();
    const result = await runRetention(getDatabase(), {
      mode: "apply",
      now: NOW,
      categories: [
        "audit-events",
        "applications",
        "awards-and-disbursements",
        "invoices-and-subscriptions",
      ],
    });
    for (const outcome of result.outcomes) {
      expect(outcome.status).toBe("PROTECTED");
      expect(outcome.deleted).toBe(0);
    }
    const audit = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, userId));
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });

  it("marks categories without an approved schedule as non-actionable", async () => {
    await seedAuthArtefacts();
    const result = await runRetention(getDatabase(), {
      mode: "apply",
      now: NOW,
      categories: ["unverified-accounts", "documents", "discovery-candidates"],
    });
    expect(result.outcomes.map((item) => item.status)).toEqual([
      "PROPOSED",
      "BLOCKED",
      "PROPOSED",
    ]);
    expect(result.outcomes.every((item) => item.deleted === 0)).toBe(true);
  });

  it("rejects an unknown category", async () => {
    await expectCode(
      runRetention(getDatabase(), { categories: ["not-a-category"], now: NOW }),
      "BAD_REQUEST",
    );
  });

  it("publishes a schedule for every category", () => {
    for (const category of RETENTION_CATEGORIES) {
      expect(category.rationale.length).toBeGreaterThan(20);
      expect(["ENFORCED", "PROPOSED", "BLOCKED", "PROTECTED"]).toContain(category.status);
    }
  });
});
