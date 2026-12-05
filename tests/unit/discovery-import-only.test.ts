import { describe, expect, it } from "vitest";

import { isImportOnlySource } from "@/modules/discovery/ingestion/pipeline";

describe("import-only discovery sources", () => {
  it("recognises the flag", () => {
    expect(isImportOnlySource({ config: { importOnly: true } })).toBe(true);
  });

  it("treats an absent, empty or unrelated config as crawlable", () => {
    expect(isImportOnlySource({})).toBe(false);
    expect(isImportOnlySource({ config: null })).toBe(false);
    expect(isImportOnlySource({ config: {} })).toBe(false);
    expect(isImportOnlySource({ config: { importOnly: "yes" } })).toBe(false);
    expect(isImportOnlySource({ config: ["importOnly"] })).toBe(false);
  });
});
