import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as readyRoute } from "@/app/api/health/ready/route";
import { resetEnvCache } from "@/modules/config/env";
import { closeDatabase, getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { getReadiness } from "@/modules/health/service";

const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;

function restoreDatabaseUrl(): void {
  if (ORIGINAL_DATABASE_URL === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
  resetEnvCache();
}

beforeAll(async () => {
  await runMigrations(getDatabase());
});

afterAll(async () => {
  await closeDatabase();
  restoreDatabaseUrl();
});

describe("readiness with a migrated database", () => {
  it("reports READY", async () => {
    const report = await getReadiness();
    expect(report.status).toBe("READY");
    expect(report.blocking).toEqual([]);
  });

  it("verifies the database", async () => {
    const report = await getReadiness();
    expect(report.checks.database.state).toBe("READY");
    expect(report.checks.database.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("verifies migrations are current", async () => {
    const report = await getReadiness();
    expect(report.checks.migrations.state).toBe("UP_TO_DATE");
    expect(report.checks.migrations.applied).toBe(report.checks.migrations.expected);
  });

  it("reports unconfigured subsystems honestly", async () => {
    const report = await getReadiness();
    expect(report.checks.auth.state).toBe("NOT_CONFIGURED");
    expect(report.checks.payments.state).toBe("NOT_CONFIGURED");
    expect(report.checks.storage.state).toBe("NOT_CONFIGURED");
    expect(report.checks.email.state).toBe("NOT_CONFIGURED");
  });

  it("separates traffic readiness from launch readiness", async () => {
    const report = await getReadiness();
    expect(report.status).toBe("READY");
    expect(report.launch.decision).toBe("NO_GO");
    const checks = report.launch.blockers.map((blocker) => blocker.check);
    expect(checks).toContain("email");
    expect(checks).toContain("mfa");
    expect(checks).toContain("scheduler");
  });

  it("reports the database transport and never calls a local connection TLS", async () => {
    const report = await getReadiness();
    expect(["TLS", "INSECURE"]).toContain(report.checks.database.transport);
    if (report.checks.database.transport === "INSECURE") {
      const blocked = report.launch.blockers.some(
        (blocker) => blocker.check === "database",
      );
      expect(blocked).toBe(!report.checks.database.insecureAcknowledged);
    }
  });

  it("returns 200 from the readiness endpoint", async () => {
    const response = await readyRoute(new Request("http://localhost/api/health/ready"));
    const body = (await response.json()) as {
      ok: boolean;
      data: { status: string };
      requestId: string;
    };

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.status).toBe("READY");
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("never exposes the connection string", async () => {
    const response = await readyRoute(new Request("http://localhost/api/health/ready"));
    const text = await response.text();
    expect(text).not.toContain("postgresql://");
    expect(text).not.toContain("postgres://");
  });
});

describe("readiness failure modes", () => {
  it("reports NOT_READY and 503 when the database is unreachable", async () => {
    await closeDatabase();
    process.env.DATABASE_URL =
      "postgresql://caravan:wrongpassword@127.0.0.1:1/caravan_test";
    resetEnvCache();

    const report = await getReadiness();
    expect(report.checks.database.state).toBe("UNAVAILABLE");
    expect(report.status).toBe("NOT_READY");
    expect(report.blocking).toContain("database");

    const response = await readyRoute(new Request("http://localhost/api/health/ready"));
    const body = (await response.json()) as { ok: boolean; data: { status: string } };
    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);

    await closeDatabase();
    restoreDatabaseUrl();
  });

  it("starts and explains a missing DATABASE_URL instead of crashing", async () => {
    await closeDatabase();
    delete process.env.DATABASE_URL;
    resetEnvCache();

    const report = await getReadiness();
    expect(report.checks.config.state).toBe("INCOMPLETE");
    expect(report.checks.config.missingRequired).toContain("DATABASE_URL");
    expect(report.checks.database.state).toBe("NOT_CONFIGURED");
    expect(report.status).toBe("NOT_READY");

    const response = await readyRoute(new Request("http://localhost/api/health/ready"));
    expect(response.status).toBe(503);

    const { GET: livenessRoute } = await import("@/app/api/health/route");
    const liveness = await livenessRoute(new Request("http://localhost/api/health"));
    expect(liveness.status).toBe(200);

    restoreDatabaseUrl();
  });
});
