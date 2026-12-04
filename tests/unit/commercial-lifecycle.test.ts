import { describe, expect, it } from "vitest";

import {
  SUBSCRIPTION_TRANSITIONS,
  addInterval,
  canTransitionSubscription,
} from "@/modules/commercial/lifecycle";

describe("subscription lifecycle", () => {
  it("allows only the documented transitions", () => {
    expect(canTransitionSubscription("pending", "active")).toBe(true);
    expect(canTransitionSubscription("pending", "expired")).toBe(false);
    expect(canTransitionSubscription("active", "cancelled")).toBe(true);
    expect(canTransitionSubscription("cancelled", "active")).toBe(false);
    expect(canTransitionSubscription("expired", "active")).toBe(false);
    expect(canTransitionSubscription("suspended", "active")).toBe(true);
    expect(canTransitionSubscription("past_due", "active")).toBe(true);
  });

  it("gives terminal states no transitions", () => {
    expect(SUBSCRIPTION_TRANSITIONS.cancelled).toHaveLength(0);
    expect(SUBSCRIPTION_TRANSITIONS.expired).toHaveLength(0);
  });

  it("clamps month-end renewals instead of overflowing", () => {
    expect(addInterval(new Date("2026-01-31T00:00:00Z"), "monthly").toISOString()).toBe(
      "2026-02-28T00:00:00.000Z",
    );
    expect(addInterval(new Date("2024-01-31T00:00:00Z"), "monthly").toISOString()).toBe(
      "2024-02-29T00:00:00.000Z",
    );
    expect(addInterval(new Date("2026-12-15T00:00:00Z"), "annual").toISOString()).toBe(
      "2027-12-15T00:00:00.000Z",
    );
  });
});
