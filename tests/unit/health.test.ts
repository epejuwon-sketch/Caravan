import { describe, expect, it } from "vitest";

import packageJson from "../../package.json";
import { getReadiness, getLiveness, readinessHttpStatus } from "@/modules/health/service";

describe("getLiveness", () => {
  it("reports UP with service metadata", () => {
    const report = getLiveness();
    expect(report.status).toBe("UP");
    expect(report.service.name).toBe("CARAVAN");
    expect(report.service.version).toBe(packageJson.version);
    expect(report.service.environment).toBe("test");
    expect(typeof report.uptimeSeconds).toBe("number");
    expect(report.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it("returns an ISO timestamp", () => {
    expect(Number.isNaN(Date.parse(getLiveness().checkedAt))).toBe(false);
  });
});

describe("getReadiness", () => {
  it("reports the security checks instead of hiding them", async () => {
    const report = await getReadiness();
    expect(report.checks.rateLimit.backend).toBe("memory");
    expect(report.checks.rateLimit.shared).toBe(false);
    expect(report.checks.rateLimit.failMode).toBe("closed");
    expect(report.checks.mfa.configured).toBe(false);
    expect(report.checks.mfa.enforcement).toBe("optional");
    expect(report.checks.scheduler.state).toBe("NOT_CONFIGURED");
  });

  it("does not block readiness on optional security subsystems", async () => {
    const report = await getReadiness();
    expect(report.blocking).not.toContain("rateLimit");
    expect(report.blocking).not.toContain("mfa");
    expect(report.blocking).not.toContain("scheduler");
  });
});

describe("readinessHttpStatus", () => {
  it("returns 200 only for READY", () => {
    expect(readinessHttpStatus("READY")).toBe(200);
  });

  it("returns 503 for partial states", () => {
    expect(readinessHttpStatus("DEGRADED")).toBe(503);
    expect(readinessHttpStatus("NOT_READY")).toBe(503);
  });
});
