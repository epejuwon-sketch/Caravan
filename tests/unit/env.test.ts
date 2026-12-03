import { describe, expect, it } from "vitest";

import { readEnv } from "@/modules/config/env";

function minimalEnv(): Record<string, string> {
  return {
    NODE_ENV: "test",
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgresql://caravan:devpass@localhost:5432/caravan_test",
  };
}

describe("readEnv", () => {
  it("accepts a complete minimal environment", () => {
    const report = readEnv(minimalEnv());
    expect(report.missingRequired).toEqual([]);
    expect(report.invalid).toEqual([]);
    expect(report.values.DATABASE_URL).toBe(minimalEnv().DATABASE_URL);
  });

  it("reports a missing required database URL", () => {
    const env = minimalEnv();
    delete (env as Record<string, string | undefined>).DATABASE_URL;
    const report = readEnv(env);
    expect(report.missingRequired).toContain("DATABASE_URL");
    expect(report.values.DATABASE_URL).toBeUndefined();
  });

  it("treats a blank value as missing rather than valid", () => {
    const report = readEnv({ ...minimalEnv(), DATABASE_URL: "   " });
    expect(report.missingRequired).toContain("DATABASE_URL");
  });

  it("rejects a non-PostgreSQL database URL", () => {
    const report = readEnv({
      ...minimalEnv(),
      DATABASE_URL: "mysql://caravan:pass@localhost:3306/db",
    });
    expect(report.invalid).toContain("DATABASE_URL");
    expect(report.values.DATABASE_URL).toBeUndefined();
  });

  it("rejects an invalid application URL", () => {
    const report = readEnv({ ...minimalEnv(), APP_URL: "not-a-url" });
    expect(report.invalid).toContain("APP_URL");
  });

  it("rejects a non-http application URL", () => {
    const report = readEnv({ ...minimalEnv(), APP_URL: "ftp://example.com" });
    expect(report.invalid).toContain("APP_URL");
  });

  it("applies documented defaults", () => {
    const report = readEnv(minimalEnv());
    expect(report.values.LOG_LEVEL).toBe("info");
    expect(report.values.DATABASE_POOL_MAX).toBe("10");
    expect(report.values.BILLING_LIVE_ENABLED).toBe("false");
  });

  it("does not require production-only keys outside production", () => {
    const report = readEnv(minimalEnv());
    expect(report.missingRequired).not.toContain("AUTH_SECRET");
    expect(report.statuses.find((s) => s.key === "AUTH_SECRET")?.requiredNow).toBe(false);
  });

  it("requires AUTH_SECRET in production", () => {
    const report = readEnv({ ...minimalEnv(), NODE_ENV: "production" });
    expect(report.missingRequired).toContain("AUTH_SECRET");
  });

  it("rejects a short AUTH_SECRET in production", () => {
    const report = readEnv({
      ...minimalEnv(),
      NODE_ENV: "production",
      AUTH_SECRET: "too-short",
    });
    expect(report.invalid).toContain("AUTH_SECRET");
  });

  it("accepts a long AUTH_SECRET in production", () => {
    const report = readEnv({
      ...minimalEnv(),
      NODE_ENV: "production",
      AUTH_SECRET: "a".repeat(48),
    });
    expect(report.invalid).not.toContain("AUTH_SECRET");
    expect(report.missingRequired).toEqual([]);
  });

  it("rejects malformed booleans", () => {
    const report = readEnv({ ...minimalEnv(), BILLING_LIVE_ENABLED: "yes" });
    expect(report.invalid).toContain("BILLING_LIVE_ENABLED");
  });

  it("rejects values outside an enum", () => {
    const report = readEnv({ ...minimalEnv(), STORAGE_DRIVER: "dropbox" });
    expect(report.invalid).toContain("STORAGE_DRIVER");
  });

  it("never exposes secret values in status entries", () => {
    const report = readEnv(minimalEnv());
    const serialised = JSON.stringify(report.statuses);
    expect(serialised).not.toContain("devpass");
    expect(report.statuses.every((s) => Object.keys(s).every((k) => k !== "value"))).toBe(
      true,
    );
  });
});
