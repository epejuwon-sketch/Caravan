import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetEnvCache } from "@/modules/config/env";
import {
  assertPaymentSafety,
  detectFlutterwaveMode,
  detectPaystackMode,
  getPaymentStatus,
  PaymentSafetyError,
} from "@/modules/config/payments";

const ORIGINAL_ENV = { ...process.env };

function setEnv(overrides: Record<string, string>): void {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("PAYSTACK_") || key.startsWith("FLUTTERWAVE_")) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, {
    NODE_ENV: "test",
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgresql://caravan:devpass@localhost:5432/caravan_test",
    BILLING_LIVE_ENABLED: "false",
    ...overrides,
  });
  resetEnvCache();
}

beforeEach(() => setEnv({}));
afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetEnvCache();
});

describe("detectPaystackMode", () => {
  it("returns NOT_CONFIGURED without keys", () => {
    expect(detectPaystackMode(undefined, undefined)).toBe("NOT_CONFIGURED");
  });

  it("detects test keys", () => {
    expect(detectPaystackMode("sk_test_abc123", "pk_test_abc123")).toBe("TEST");
  });

  it("detects live keys", () => {
    expect(detectPaystackMode("sk_live_abc123", undefined)).toBe("LIVE");
  });

  it("reports MIXED when test and live keys coexist", () => {
    expect(detectPaystackMode("sk_test_abc", "pk_live_abc")).toBe("MIXED");
  });

  it("reports UNKNOWN for an unrecognised prefix", () => {
    expect(detectPaystackMode("something-else", undefined)).toBe("UNKNOWN");
  });
});

describe("detectFlutterwaveMode", () => {
  it("detects test keys", () => {
    expect(detectFlutterwaveMode("FLWSECK_TEST-abc", "FLWPUBK_TEST-abc")).toBe("TEST");
  });

  it("detects live keys", () => {
    expect(detectFlutterwaveMode("FLWSECK-abc", undefined)).toBe("LIVE");
  });
});

describe("getPaymentStatus", () => {
  it("is not configured by default", () => {
    const status = getPaymentStatus();
    expect(status.mode).toBe("NOT_CONFIGURED");
    expect(status.safe).toBe(true);
  });

  it("flags live keys without explicit approval as unsafe", () => {
    setEnv({ PAYSTACK_SECRET_KEY: "sk_live_realkey" });
    const status = getPaymentStatus();
    expect(status.mode).toBe("LIVE");
    expect(status.liveEnabled).toBe(false);
    expect(status.safe).toBe(false);
    expect(status.reasons.join(" ")).toContain("BILLING_LIVE_ENABLED");
  });

  it("treats live keys as safe only when live billing is approved", () => {
    setEnv({ PAYSTACK_SECRET_KEY: "sk_live_realkey", BILLING_LIVE_ENABLED: "true" });
    const status = getPaymentStatus();
    expect(status.safe).toBe(true);
  });

  it("flags mixed keys as unsafe", () => {
    setEnv({
      PAYSTACK_SECRET_KEY: "sk_test_abc",
      FLUTTERWAVE_SECRET_KEY: "FLWSECK-live",
    });
    const status = getPaymentStatus();
    expect(status.mode).toBe("MIXED");
    expect(status.safe).toBe(false);
  });

  it("never includes key material in its output", () => {
    setEnv({ PAYSTACK_SECRET_KEY: "sk_test_verysecretvalue" });
    const serialised = JSON.stringify(getPaymentStatus());
    expect(serialised).not.toContain("verysecretvalue");
  });
});

describe("assertPaymentSafety", () => {
  it("throws when no provider is configured", () => {
    expect(() => assertPaymentSafety()).toThrow(PaymentSafetyError);
  });

  it("throws when live keys exist without approval", () => {
    setEnv({ PAYSTACK_SECRET_KEY: "sk_live_realkey" });
    expect(() => assertPaymentSafety()).toThrow(/BILLING_LIVE_ENABLED/);
  });

  it("allows test-mode operation", () => {
    setEnv({ PAYSTACK_SECRET_KEY: "sk_test_abc" });
    expect(() => assertPaymentSafety()).not.toThrow();
  });
});
