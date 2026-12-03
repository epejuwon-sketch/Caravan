import { describe, expect, it } from "vitest";

import packageJson from "../../package.json";
import { getLiveness, readinessHttpStatus } from "@/modules/health/service";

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

describe("readinessHttpStatus", () => {
  it("returns 200 only for READY", () => {
    expect(readinessHttpStatus("READY")).toBe(200);
  });

  it("returns 503 for partial states", () => {
    expect(readinessHttpStatus("DEGRADED")).toBe(503);
    expect(readinessHttpStatus("NOT_READY")).toBe(503);
  });
});
