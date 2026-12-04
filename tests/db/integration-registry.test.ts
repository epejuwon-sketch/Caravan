import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { resetEnvCache } from "@/modules/config/env";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { auditEvents, integrationRecords } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  approveProductionUse,
  configureIntegration,
  getIntegrationHealth,
  listIntegrationHealth,
  runConnectionTest,
  type FetchLike,
} from "@/modules/integrations/registry";

import { makeReviewerAccount } from "./review-helpers";
import { truncateRegistry } from "./registry-helpers";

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

const ENV_KEYS = ["PAYSTACK_SECRET_KEY", "BILLING_LIVE_ENABLED"] as const;
const saved = new Map<string, string | undefined>();

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  resetEnvCache();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetEnvCache();
});

function setEnv(key: (typeof ENV_KEYS)[number], value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  resetEnvCache();
}

const OPERATOR_PERMISSIONS = ["platform.operate", "security.oversight"] as const;

async function operator(email = "integrator@example.com") {
  return makeReviewerAccount(email, [...OPERATOR_PERMISSIONS]);
}

describe("integration registry", () => {
  it("reports a provider without credentials as not configured", async () => {
    const { actor } = await operator();
    const entry = await getIntegrationHealth(getDatabase(), actor, "paystack");
    expect(entry.status).toBe("NOT_CONFIGURED");
    expect(entry.requiredEnv).toEqual([{ key: "PAYSTACK_SECRET_KEY", present: false }]);
    expect(entry.lastSuccessAt).toBeNull();
  });

  it("refuses configuration from a reviewer without platform.operate", async () => {
    const { actor } = await makeReviewerAccount("narrow@example.com", [
      "application.review",
    ]);
    await expectCode(
      configureIntegration(getDatabase(), actor, {
        provider: "paystack",
        configuration: { mode: "test" },
      }),
      "FORBIDDEN",
    );
  });

  it("rejects a credential pasted into configuration", async () => {
    const { actor } = await operator();
    await expectCode(
      configureIntegration(getDatabase(), actor, {
        provider: "paystack",
        configuration: { mode: "test", secretKey: "sk_test_123" },
      }),
      "BAD_REQUEST",
    );
    const rows = await getDatabase().select().from(integrationRecords);
    expect(rows).toHaveLength(0);
  });

  it("saves non-secret configuration as pending verification, never connected", async () => {
    const { actor } = await operator();
    setEnv("PAYSTACK_SECRET_KEY", "sk_test_probe");
    const entry = await configureIntegration(getDatabase(), actor, {
      provider: "paystack",
      configuration: { mode: "test", settlementCurrency: "NGN" },
    });
    expect(entry.status).toBe("PENDING_VERIFICATION");
    expect(entry.recordedStatus).toBe("PENDING_VERIFICATION");

    const [row] = await getDatabase()
      .select()
      .from(integrationRecords)
      .where(eq(integrationRecords.provider, "paystack"));
    expect(row?.status).toBe("PENDING_VERIFICATION");
    expect(row?.lastSuccessAt).toBeNull();
  });

  it("refuses live mode while billing is disabled", async () => {
    const { actor } = await operator();
    await expectCode(
      configureIntegration(getDatabase(), actor, {
        provider: "paystack",
        configuration: { mode: "live" },
      }),
      "FORBIDDEN",
    );
  });

  it("promotes to connected only after a passing test", async () => {
    const { actor } = await operator();
    setEnv("PAYSTACK_SECRET_KEY", "sk_test_probe");
    const fetchImpl: FetchLike = async () => ({ ok: true, status: 200 });

    const result = await runConnectionTest(getDatabase(), actor, "paystack", {
      fetchImpl,
    });
    expect(result.outcome.ok).toBe(true);
    expect(result.entry.status).toBe("CONNECTED");
    expect(result.entry.lastSuccessAt).not.toBeNull();
  });

  it("records a rejection as degraded with an error category", async () => {
    const { actor } = await operator();
    setEnv("PAYSTACK_SECRET_KEY", "sk_test_probe");
    const fetchImpl: FetchLike = async () => ({ ok: false, status: 401 });

    const result = await runConnectionTest(getDatabase(), actor, "paystack", {
      fetchImpl,
    });
    expect(result.outcome).toEqual({
      ok: false,
      errorCategory: "unauthorized",
      detail: expect.any(String),
    });
    expect(result.entry.status).toBe("DEGRADED");
    expect(result.entry.lastErrorCategory).toBe("unauthorized");
    expect(result.entry.lastSuccessAt).toBeNull();
  });

  it("downgrades a connected provider when the credential disappears", async () => {
    const { actor } = await operator();
    setEnv("PAYSTACK_SECRET_KEY", "sk_test_probe");
    await runConnectionTest(getDatabase(), actor, "paystack", {
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    setEnv("PAYSTACK_SECRET_KEY", undefined);

    const entry = await getIntegrationHealth(getDatabase(), actor, "paystack");
    expect(entry.status).toBe("DEGRADED");
    expect(entry.notes.join(" ")).toContain("no longer present");
  });

  it("refuses production approval without a passed test", async () => {
    const { actor } = await operator();
    await expectCode(approveProductionUse(getDatabase(), actor, "paystack"), "CONFLICT");
  });

  it("approves production use after a passed test and records it", async () => {
    const { actor } = await operator();
    setEnv("PAYSTACK_SECRET_KEY", "sk_test_probe");
    await runConnectionTest(getDatabase(), actor, "paystack", {
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });

    const entry = await approveProductionUse(getDatabase(), actor, "paystack");
    expect(entry.productionApprovedAt).not.toBeNull();

    const events = await getDatabase()
      .select({ eventType: auditEvents.eventType })
      .from(auditEvents)
      .where(eq(auditEvents.entityRef, "paystack"));
    expect(events.map((event) => event.eventType)).toEqual(
      expect.arrayContaining([
        "integration.test_passed",
        "integration.production_approved",
      ]),
    );
  });

  it("lists every catalogue provider, including ones with no record", async () => {
    const { actor } = await operator();
    const entries = await listIntegrationHealth(getDatabase(), actor);
    expect(entries.length).toBeGreaterThan(5);
    expect(entries.every((entry) => entry.status.length > 0)).toBe(true);
    expect(entries.find((entry) => entry.provider === "paystack")?.testable).toBe(true);
  });
});
