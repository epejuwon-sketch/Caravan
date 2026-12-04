import { describe, expect, it } from "vitest";

import {
  ENTITLEMENT_CATALOGUE,
  PLANNED_ENTITLEMENTS,
  RECORD_COUNTED_LIMITS,
} from "@/modules/commercial/entitlements/catalog";
import {
  canConsume,
  decisionFor,
  evaluateEntitlements,
  resolveAccessState,
  type PlanEntitlementRecord,
} from "@/modules/commercial/entitlements/evaluate";

const NOW = new Date("2026-06-01T12:00:00Z");

function paidRows(): PlanEntitlementRecord[] {
  return [
    { featureKey: "applications.active", enabled: true, limitValue: 10 },
    { featureKey: "readiness.assessments", enabled: true, limitValue: 50 },
    { featureKey: "organisations.active", enabled: true, limitValue: 1 },
    { featureKey: "organisation.seats", enabled: true, limitValue: 2 },
    { featureKey: "applications.funding_tracking", enabled: true, limitValue: null },
    { featureKey: "catalogue.access", enabled: true, limitValue: null },
  ];
}

const ACTIVE = {
  status: "active" as const,
  source: "paid" as const,
  cancelAtPeriodEnd: false,
  currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
  trialEndsAt: null,
};

describe("entitlement evaluation", () => {
  it("gives a free account the free allowance and no paid features", () => {
    const evaluation = evaluateEntitlements({
      plan: null,
      entitlements: [],
      usage: { "applications.active": 1 },
      subscription: null,
      now: NOW,
    });

    expect(evaluation.access).toBe("free");
    const applications = decisionFor(evaluation, "applications.active");
    expect(applications.limit).toBe(1);
    expect(applications.exhausted).toBe(true);
    expect(applications.allowed).toBe(false);
    expect(applications.upgradeRequired).toBe(true);
    expect(decisionFor(evaluation, "applications.funding_tracking").allowed).toBe(false);
  });

  it("never gates the public catalogue, even with no plan", () => {
    const evaluation = evaluateEntitlements({
      plan: null,
      entitlements: [],
      usage: {},
      subscription: null,
      now: NOW,
    });
    const catalogue = decisionFor(evaluation, "catalogue.access");
    expect(catalogue.allowed).toBe(true);
    expect(catalogue.limit).toBeNull();
  });

  it("applies a paid plan's limits and marks exhausted limits", () => {
    const evaluation = evaluateEntitlements({
      plan: { slug: "pro", name: "Pro" },
      entitlements: paidRows(),
      usage: { "applications.active": 10, "readiness.assessments": 2 },
      subscription: ACTIVE,
      now: NOW,
    });

    expect(evaluation.access).toBe("paid");
    const applications = decisionFor(evaluation, "applications.active");
    expect(applications.limit).toBe(10);
    expect(applications.remaining).toBe(0);
    expect(applications.allowed).toBe(false);
    expect(canConsume(applications)).toBe(false);

    const readiness = decisionFor(evaluation, "readiness.assessments");
    expect(readiness.allowed).toBe(true);
    expect(canConsume(readiness, 48)).toBe(true);
    expect(canConsume(readiness, 49)).toBe(false);
    expect(decisionFor(evaluation, "applications.funding_tracking").allowed).toBe(true);
  });

  it("keeps paid features during a payment grace period, with a warning", () => {
    const evaluation = evaluateEntitlements({
      plan: { slug: "pro", name: "Pro" },
      entitlements: paidRows(),
      usage: {},
      subscription: { ...ACTIVE, status: "past_due" },
      now: NOW,
    });
    expect(evaluation.access).toBe("grace");
    expect(evaluation.warnings).toHaveLength(1);
    expect(decisionFor(evaluation, "applications.funding_tracking").allowed).toBe(true);
  });

  it("drops to the free allowance after a subscription ends", () => {
    const evaluation = evaluateEntitlements({
      plan: { slug: "pro", name: "Pro" },
      entitlements: paidRows(),
      usage: { "applications.active": 4 },
      subscription: {
        ...ACTIVE,
        status: "cancelled",
        currentPeriodEnd: new Date("2026-05-01T00:00:00Z"),
      },
      now: NOW,
    });
    expect(evaluation.access).toBe("read_only");
    expect(evaluation.plan).toBeNull();
    const applications = decisionFor(evaluation, "applications.active");
    expect(applications.limit).toBe(1);
    expect(applications.used).toBe(4);
    expect(applications.remaining).toBe(0);
    expect(applications.allowed).toBe(false);
  });

  it("treats a plan feature that is not built as unavailable, never as allowed", () => {
    const evaluation = evaluateEntitlements({
      plan: { slug: "business", name: "Business" },
      entitlements: [
        ...paidRows(),
        { featureKey: "export.data", enabled: true, limitValue: null },
      ],
      usage: {},
      subscription: ACTIVE,
      now: NOW,
    });
    const exportDecision = decisionFor(evaluation, "export.data");
    expect(exportDecision.capability).toBe("planned");
    expect(exportDecision.allowed).toBe(false);
    expect(exportDecision.included).toBe(false);
  });

  it("resolves access state from every subscription status", () => {
    expect(resolveAccessState(null, NOW)).toBe("free");
    expect(resolveAccessState({ ...ACTIVE, status: "pending" }, NOW)).toBe("free");
    expect(resolveAccessState({ ...ACTIVE, status: "active" }, NOW)).toBe("paid");
    expect(
      resolveAccessState(
        { ...ACTIVE, status: "trial", trialEndsAt: new Date("2026-06-02T00:00:00Z") },
        NOW,
      ),
    ).toBe("paid");
    expect(
      resolveAccessState(
        { ...ACTIVE, status: "trial", trialEndsAt: new Date("2026-05-01T00:00:00Z") },
        NOW,
      ),
    ).toBe("read_only");
    expect(resolveAccessState({ ...ACTIVE, status: "past_due" }, NOW)).toBe("grace");
    expect(resolveAccessState({ ...ACTIVE, status: "suspended" }, NOW)).toBe("read_only");
    expect(resolveAccessState({ ...ACTIVE, status: "expired" }, NOW)).toBe("read_only");
  });

  it("keeps the catalogue internally consistent", () => {
    const keys = ENTITLEMENT_CATALOGUE.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const planned of PLANNED_ENTITLEMENTS) {
      expect(planned.capability).toBe("planned");
    }
    for (const key of RECORD_COUNTED_LIMITS) {
      expect(ENTITLEMENT_CATALOGUE.find((entry) => entry.key === key)).toBeDefined();
    }
    for (const definition of ENTITLEMENT_CATALOGUE) {
      if (definition.kind === "limit" && definition.capability === "available") {
        expect(
          definition.usageFeature !== null ||
            ["organisation.seats", "organisations.active"].includes(definition.key),
        ).toBe(true);
      }
    }
  });
});
