import { describe, expect, it } from "vitest";

import { ENTITLEMENT_CATALOGUE } from "@/modules/commercial/entitlements/catalog";
import { PROPOSED_PLANS } from "@/modules/commercial/plans/catalogue";

describe("proposed plan catalogue", () => {
  it("has unique slugs, ranks and one free baseline", () => {
    const slugs = PROPOSED_PLANS.map((plan) => plan.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const ranks = PROPOSED_PLANS.map((plan) => plan.tierRank);
    expect(new Set(ranks).size).toBe(ranks.length);

    const active = PROPOSED_PLANS.filter((plan) => plan.planStatus === "active");
    expect(active.map((plan) => plan.slug)).toEqual(["free"]);
  });

  it("only attaches features that exist and are enforced", () => {
    const available = new Set(
      ENTITLEMENT_CATALOGUE.filter((entry) => entry.capability === "available").map(
        (entry) => entry.key,
      ),
    );
    for (const plan of PROPOSED_PLANS) {
      for (const entitlement of plan.entitlements) {
        expect(available.has(entitlement.key)).toBe(true);
      }
    }
  });

  it("gives every paid plan draft prices and the free plan none", () => {
    for (const plan of PROPOSED_PLANS) {
      if (plan.slug === "free") {
        expect(plan.prices).toHaveLength(0);
        continue;
      }
      expect(plan.prices.length).toBeGreaterThan(0);
      for (const price of plan.prices) {
        expect(Number.isInteger(price.amountMinor)).toBe(true);
        expect(price.amountMinor).toBeGreaterThan(0);
        expect(price.notes.length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps limits monotonic as the tier rises", () => {
    const ordered = [...PROPOSED_PLANS].sort((a, b) => a.tierRank - b.tierRank);
    let previousApplications = -1;
    for (const plan of ordered) {
      const applications = plan.entitlements.find(
        (entry) => entry.key === "applications.active",
      );
      if (!applications) continue;
      const value = applications.limit ?? Number.POSITIVE_INFINITY;
      expect(value).toBeGreaterThanOrEqual(previousApplications);
      previousApplications = applications.limit ?? Number.POSITIVE_INFINITY;
    }
  });
});
