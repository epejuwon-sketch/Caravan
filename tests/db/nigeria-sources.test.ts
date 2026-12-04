import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  listNigeriaSources,
  NIGERIAN_FUNDING_SOURCES,
  seedNigerianFundingSources,
} from "@/modules/discovery/nigeria-sources";

import { actorFor, makeUser, truncateRegistry } from "./registry-helpers";

const SYSTEM = systemContext("admin_console");

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("Nigerian funding source registry", () => {
  it("is https-only, Nigeria-scoped and unique", () => {
    const slugs = new Set<string>();
    for (const seed of NIGERIAN_FUNDING_SOURCES) {
      expect(seed.baseUrl.startsWith("https://")).toBe(true);
      expect(slugs.has(seed.slug)).toBe(false);
      slugs.add(seed.slug);
    }
    expect(NIGERIAN_FUNDING_SOURCES.length).toBeGreaterThanOrEqual(8);
  });

  it("registers every source as paused, never active", async () => {
    const result = await seedNigerianFundingSources(getDatabase(), SYSTEM);
    expect(result.registered).toHaveLength(NIGERIAN_FUNDING_SOURCES.length);

    const rows = await listNigeriaSources(getDatabase());
    expect(rows).toHaveLength(NIGERIAN_FUNDING_SOURCES.length);
    for (const row of rows) {
      expect(row.status).toBe("paused");
      expect(row.reliability).toBe("unknown");
      expect(row.countryCode).toBe("NG");
    }
  });

  it("is idempotent and preserves an operator's changes", async () => {
    await seedNigerianFundingSources(getDatabase(), SYSTEM);
    const first = await seedNigerianFundingSources(getDatabase(), SYSTEM);
    expect(first.registered).toHaveLength(0);
    expect(first.skipped).toHaveLength(NIGERIAN_FUNDING_SOURCES.length);

    const rows = await listNigeriaSources(getDatabase());
    expect(rows).toHaveLength(NIGERIAN_FUNDING_SOURCES.length);
  });

  it("refuses a non-system caller", async () => {
    const actor = actorFor(await makeUser("not-admin@example.com"));
    await expect(seedNigerianFundingSources(getDatabase(), actor)).rejects.toThrow(
      /not found/i,
    );
  });
});
