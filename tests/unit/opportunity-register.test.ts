import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { curatedRowSchema } from "@/modules/discovery/schemas";

const REGISTER_PATH = join(process.cwd(), "governance", "opportunity-register.json");

function loadRows(): unknown[] {
  return JSON.parse(readFileSync(REGISTER_PATH, "utf8")) as unknown[];
}

/**
 * The register is a governance artefact: a row that does not carry its own
 * official URL, provider and wording is not evidence, so the file is checked
 * before it can be imported.
 */
describe("curated opportunity register", () => {
  it("parses every row against the curated schema", () => {
    const rows = loadRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const parsed = curatedRowSchema.safeParse(row);
      expect(parsed.success, JSON.stringify(row).slice(0, 200)).toBe(true);
    }
  });

  it("gives every row an official https source and a provider", () => {
    for (const row of loadRows() as Record<string, string>[]) {
      expect(row.url?.startsWith("https://")).toBe(true);
      expect((row.provider ?? "").length).toBeGreaterThan(1);
      expect((row.summary ?? "").length).toBeGreaterThan(40);
    }
  });

  it("records an eligibility country or an explicit international scope", () => {
    for (const row of loadRows() as Record<string, string>[]) {
      const scope = row.countries ?? "";
      expect(scope.length, row.title).toBeGreaterThan(0);
    }
  });

  it("does not repeat a source URL", () => {
    const urls = (loadRows() as Record<string, string>[]).map((row) => row.url);
    expect(new Set(urls).size).toBe(urls.length);
  });
});
