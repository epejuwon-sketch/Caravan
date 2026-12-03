import { describe, expect, it } from "vitest";

import { isTransitionAllowed } from "@/modules/database/repositories/opportunities";
import { normalizeEmail } from "@/modules/database/repositories/users";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

describe("email normalisation", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Ada@Example.COM ")).toBe("ada@example.com");
  });

  it("is idempotent", () => {
    const once = normalizeEmail("Founder@Caravan.Africa");
    expect(normalizeEmail(once)).toBe(once);
  });
});

describe("opportunity workflow", () => {
  it("allows the documented review path", () => {
    expect(isTransitionAllowed("draft", "pending_review")).toBe(true);
    expect(isTransitionAllowed("pending_review", "verified")).toBe(true);
    expect(isTransitionAllowed("verified", "published")).toBe(true);
    expect(isTransitionAllowed("published", "expired")).toBe(true);
  });

  it("refuses to skip review or evidence", () => {
    expect(isTransitionAllowed("draft", "published")).toBe(false);
    expect(isTransitionAllowed("pending_review", "published")).toBe(false);
    expect(isTransitionAllowed("rejected", "published")).toBe(false);
  });

  it("refuses to resurrect an expired opportunity", () => {
    expect(isTransitionAllowed("expired", "published")).toBe(false);
    expect(isTransitionAllowed("expired", "archived")).toBe(true);
  });
});

describe("reference seed shape", () => {
  it("is a function that requires an explicit database", () => {
    expect(typeof seedReferenceData).toBe("function");
    expect(seedReferenceData.length).toBe(1);
  });
});
