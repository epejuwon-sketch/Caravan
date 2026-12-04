import { describe, expect, it } from "vitest";

import { opportunitySearchSchema, parseSearchParams } from "@/modules/search/schema";

describe("opportunity search input", () => {
  it("accepts an empty query with defaults", () => {
    const parsed = opportunitySearchSchema.parse({});
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
    expect(parsed.q).toBeUndefined();
  });

  it("rejects a malformed country code", () => {
    expect(() => opportunitySearchSchema.parse({ country: "NGA" })).toThrow();
  });

  it("rejects an unknown category", () => {
    expect(() => opportunitySearchSchema.parse({ category: "not-a-category" })).toThrow();
  });

  it("rejects an unknown instrument", () => {
    expect(() => opportunitySearchSchema.parse({ instrument: "bribe" })).toThrow();
  });

  it("clamps page size and rejects a zero page", () => {
    expect(() => opportunitySearchSchema.parse({ pageSize: 500 })).toThrow();
    expect(() => opportunitySearchSchema.parse({ page: 0 })).toThrow();
  });

  it("rejects a negative amount", () => {
    expect(() => opportunitySearchSchema.parse({ minAmount: -5 })).toThrow();
  });

  it("ignores unknown query keys instead of passing them to SQL", () => {
    const params = new URLSearchParams({ q: "grant", "evil;drop": "1" });
    const parsed = parseSearchParams(params);
    expect(parsed.q).toBe("grant");
    expect(Object.keys(parsed)).not.toContain("evil;drop");
  });

  it("trims a whitespace-only query to undefined", () => {
    const parsed = parseSearchParams(new URLSearchParams({ q: "   " }));
    expect(parsed.q).toBeUndefined();
  });
});
