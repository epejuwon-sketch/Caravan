import { describe, expect, it } from "vitest";

import {
  bucketIsSensitive,
  isRateLimitPolicy,
  RATE_LIMIT_POLICIES,
} from "@/modules/security/policies";

describe("rate-limit policies", () => {
  it("defines every required sensitive policy", () => {
    for (const name of [
      "auth-signin",
      "mfa-verify",
      "invitation-accept",
      "admin-write",
      "integration-test",
      "discovery-run",
      "webhook",
    ]) {
      expect(isRateLimitPolicy(name)).toBe(true);
    }
  });

  it("keeps public reads fail-open and privileged actions fail-closed", () => {
    expect(RATE_LIMIT_POLICIES["public-search"].failClosed).toBe(false);
    expect(RATE_LIMIT_POLICIES["admin-write"].failClosed).toBe(true);
    expect(RATE_LIMIT_POLICIES["mfa-verify"].failClosed).toBe(true);
  });

  it("treats legacy bucket names by prefix", () => {
    expect(bucketIsSensitive("admin-commercial-write")).toBe(true);
    expect(bucketIsSensitive("auth")).toBe(true);
    expect(bucketIsSensitive("billing-webhook")).toBe(true);
    expect(bucketIsSensitive("search")).toBe(false);
    expect(bucketIsSensitive("opportunity-detail")).toBe(false);
  });
});
