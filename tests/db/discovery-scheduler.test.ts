import { readFileSync } from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import {
  discoveryRuns,
  discoverySources,
  opportunities,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { runDueSources } from "@/modules/discovery/scheduling/scheduler";
import { findSourceById, registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";

import { truncateRegistry } from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");
const DISCOVERY = systemContext("discovery");
const FIXTURES = path.join(process.cwd(), "tests/fixtures/publishers");
const URL_UNDER_TEST = "https://lsetf.ng/content/msme-loan-programme";

const SOURCE: DiscoverySourceInput = {
  slug: "lagos-state-employment-trust-fund",
  name: "Lagos State Employment Trust Fund",
  category: "government_portal",
  baseUrl: URL_UNDER_TEST,
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "single_page",
  allowedDomains: ["lsetf.ng"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

function page(): FetchResult {
  const body = readFileSync(path.join(FIXTURES, "lsetf-msme.html"), "utf8");
  return {
    requestedUrl: URL_UNDER_TEST,
    finalUrl: URL_UNDER_TEST,
    status: 200,
    contentType: "text/html; charset=utf-8",
    body,
    bytes: body.length,
    redirects: [],
    retrievedAt: new Date("2026-12-05T09:00:00Z"),
    attempts: 1,
  };
}

const fetcher: Fetcher = {
  async fetch(url) {
    if (url !== URL_UNDER_TEST) throw new Error(`Unexpected fetch: ${url}`);
    return page();
  },
};

async function activeSource() {
  const source = await registerSource(getDatabase(), ADMIN, SOURCE);
  await activateSource(source.id);
  const refreshed = await findSourceById(getDatabase(), ADMIN, source.id);
  return refreshed ?? source;
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("scheduled discovery pass", () => {
  it("runs a source that is due and records the run as a scheduled run", async () => {
    await activeSource();

    const summary = await runDueSources(
      getDatabase(),
      DISCOVERY,
      { fetcher },
      { limit: 5, requestId: "cron-test" },
    );

    expect(summary.attempted).toBe(1);
    expect(summary.results).toHaveLength(1);
    expect(summary.results[0]?.status).toBe("succeeded");
    expect(summary.failures).toEqual([]);

    const [run] = await getDatabase()
      .select()
      .from(discoveryRuns)
      .where(eq(discoveryRuns.id, summary.results[0]!.run.id));
    expect(run?.trigger).toBe("schedule");
    expect(run?.status).toBe("succeeded");

    // A scheduled pass still only produces drafts.
    const drafts = await getDatabase().select().from(opportunities);
    expect(drafts.length).toBeGreaterThan(0);
    expect(drafts.every((row) => row.status === "draft")).toBe(true);
  });

  it("does not run the same source twice inside its polling interval", async () => {
    await activeSource();
    await runDueSources(getDatabase(), DISCOVERY, { fetcher }, { limit: 5 });

    const second = await runDueSources(
      getDatabase(),
      DISCOVERY,
      { fetcher },
      { limit: 5 },
    );
    expect(second.attempted).toBe(0);
    expect(second.results).toEqual([]);
  });

  it("moves the source's last attempt and last success forward", async () => {
    const source = await activeSource();
    expect(source.lastAttemptAt).toBeNull();
    expect(source.lastSuccessAt).toBeNull();

    await runDueSources(getDatabase(), DISCOVERY, { fetcher }, { limit: 5 });

    const [after] = await getDatabase()
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.id, source.id));
    expect(after?.lastAttemptAt).not.toBeNull();
    expect(after?.lastSuccessAt).not.toBeNull();
  });

  it("reaps a run left running by a process that died", async () => {
    const source = await activeSource();
    const stale = new Date(Date.now() - 4 * 60 * 60 * 1000);
    await getDatabase().insert(discoveryRuns).values({
      sourceId: source.id,
      trigger: "schedule",
      status: "running",
      startedAt: stale,
      requestId: "stale-run",
      initiatedBy: "discovery",
    });

    const summary = await runDueSources(
      getDatabase(),
      DISCOVERY,
      { fetcher },
      { limit: 5 },
    );

    expect(summary.reapedRuns).toBe(1);
    const [reaped] = await getDatabase()
      .select()
      .from(discoveryRuns)
      .where(eq(discoveryRuns.requestId, "stale-run"));
    expect(reaped?.status).toBe("failed");
    expect(reaped?.errorSummary).toContain("reaped");
  });

  it("records a failed pass and waits for the next cadence rather than retrying at once", async () => {
    await activeSource();
    const failing: Fetcher = {
      async fetch() {
        throw new Error("Connection refused");
      },
    };

    const first = await runDueSources(
      getDatabase(),
      DISCOVERY,
      { fetcher: failing },
      { limit: 5 },
    );
    expect(first.results[0]?.status).toBe("failed");

    const [failedRun] = await getDatabase()
      .select()
      .from(discoveryRuns)
      .where(eq(discoveryRuns.id, first.results[0]!.run.id));
    expect(failedRun?.status).toBe("failed");
    expect(failedRun?.errorSummary).toBeTruthy();

    // The attempt is recorded, so the same pass does not hammer a source that
    // is failing; the next cadence tries again.
    const second = await runDueSources(
      getDatabase(),
      DISCOVERY,
      { fetcher },
      { limit: 5 },
    );
    expect(second.attempted).toBe(0);
  });
});
