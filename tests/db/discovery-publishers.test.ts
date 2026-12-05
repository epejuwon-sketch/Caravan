import { readFileSync } from "node:fs";
import path from "node:path";

import { and, asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import {
  discoveryCandidates,
  discoveryRunErrors,
  opportunities,
  opportunityEvidence,
  opportunityFundingAmounts,
  opportunitySources,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { runSource } from "@/modules/discovery/ingestion/pipeline";
import { findSourceById, registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";

import { truncateRegistry } from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");
const FIXTURES = path.join(process.cwd(), "tests/fixtures/publishers");

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), "utf8");
}

function page(body: string, url: string, status = 200): FetchResult {
  return {
    requestedUrl: url,
    finalUrl: url,
    status,
    contentType: "text/html; charset=utf-8",
    body,
    bytes: body.length,
    redirects: [],
    retrievedAt: new Date("2026-12-05T09:00:00Z"),
    attempts: 1,
  };
}

function fetcherFor(pages: Record<string, FetchResult | Error>): Fetcher {
  return {
    async fetch(url) {
      const entry = pages[url];
      if (!entry) throw new Error(`Unexpected fetch: ${url}`);
      if (entry instanceof Error) throw entry;
      return { ...entry, requestedUrl: url, finalUrl: url };
    },
  };
}

const LSETF_URL = "https://lsetf.ng/content/msme-loan-programme";

const LSETF_SOURCE: DiscoverySourceInput = {
  slug: "lagos-state-employment-trust-fund",
  name: "Lagos State Employment Trust Fund",
  category: "government_portal",
  baseUrl: LSETF_URL,
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "single_page",
  allowedDomains: ["lsetf.ng"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

async function sourceFor(sourceId: string) {
  const source = await findSourceById(getDatabase(), ADMIN, sourceId);
  if (!source) throw new Error("Source fixture disappeared.");
  return source;
}

async function registerSourceFixture(input: DiscoverySourceInput): Promise<string> {
  const source = await registerSource(getDatabase(), ADMIN, input);
  await activateSource(source.id);
  const refreshed = await findSourceById(getDatabase(), ADMIN, source.id);
  return (refreshed ?? source).id;
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("publisher rule: LSETF", () => {
  it("creates one draft and records every tier with its evidence", async () => {
    const sourceId = await registerSourceFixture(LSETF_SOURCE);
    const result = await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );

    expect(result.status).toBe("succeeded");
    expect(result.counts.draftCount).toBe(1);

    const [opportunity] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "MSME Loan Programme"));
    expect(opportunity).toBeDefined();
    expect(opportunity?.title).toBe("MSME Loan Programme");
    expect(opportunity?.opportunityType).toBe("loan");

    const amounts = await getDatabase()
      .select()
      .from(opportunityFundingAmounts)
      .where(eq(opportunityFundingAmounts.opportunityId, opportunity!.id))
      .orderBy(asc(opportunityFundingAmounts.sortOrder));

    expect(amounts).toHaveLength(6);
    expect(amounts.map((row) => row.kind)).toEqual([
      "minimum",
      "maximum",
      "minimum",
      "maximum",
      "minimum",
      "maximum",
    ]);
    expect(amounts[0]).toMatchObject({
      tierLabel: "LSETF Micro Enterprise Loan",
      amountMinor: 5_000_000,
      currencyCode: "NGN",
      qualifier: "per person",
    });
    expect(amounts[1]?.amountMinor).toBe(50_000_000);
    expect(amounts[5]?.amountMinor).toBe(500_000_000);
    for (const row of amounts) {
      expect(row.evidenceId).not.toBeNull();
      expect(row.sourceWording.length).toBeGreaterThan(10);
    }
  });

  it("keeps the draft unpublished, so a reviewer still decides", async () => {
    const sourceId = await registerSourceFixture(LSETF_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );
    const [opportunity] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "MSME Loan Programme"));
    expect(opportunity?.status).toBe("draft");
  });

  it("rejects a stub page through the quality gate and says why", async () => {
    const sourceId = await registerSourceFixture(LSETF_SOURCE);
    const stub = `<html><head><title>MSME Loan Programme | LSETF</title></head>
      <body class="page-node"><h1>MSME Loan Programme</h1>
      <article><p>Page under construction.</p></article></body></html>`;

    const result = await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      { fetcher: fetcherFor({ [LSETF_URL]: page(stub, LSETF_URL) }) },
    );

    expect(result.counts.draftCount).toBe(0);
    expect(result.counts.rejectedCount).toBe(1);

    const [candidate] = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.canonicalUrl, LSETF_URL));
    expect(candidate?.status).toBe("error");
    expect(candidate?.extracted).toMatchObject({
      quality: { passed: false, ruleId: "lsetf", ruleVersion: "1.0.0" },
    });

    const errors = await getDatabase()
      .select()
      .from(discoveryRunErrors)
      .where(eq(discoveryRunErrors.runId, result.run.id));
    const codes = errors.map((row) => row.code);
    expect(codes.some((code) => code.startsWith("quality_"))).toBe(true);
  });

  it("writes nothing in a dry run", async () => {
    const sourceId = await registerSourceFixture(LSETF_SOURCE);
    const result = await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual", dryRun: true },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );
    expect(result.counts.draftCount).toBe(0);
    const rows = await getDatabase().select().from(opportunityFundingAmounts);
    expect(rows).toHaveLength(0);
  });
});

describe("publisher rule: Bank of Industry", () => {
  const BOI_LISTING_URL = "https://www.boi.ng/";
  const BOI_MSMES_URL = "https://www.boi.ng/who-we-serve/msmes/";
  const BOI_ADAPTATION_URL = "https://www.boi.ng/sustainability/adaptation-fund/";
  const BOI_NEWS_URL =
    "https://www.boi.ng/boi-sustainability-conference-2026-green-finance/";
  const BOI_SECTOR_URL = "https://www.boi.ng/sector/agro-processing/";

  const BOI_SOURCE: DiscoverySourceInput = {
    slug: "bank-of-industry",
    name: "Bank of Industry",
    category: "government_portal",
    baseUrl: BOI_LISTING_URL,
    countryCode: "NG",
    languages: ["en"],
    retrievalMethod: "html",
    strategy: "listing_page",
    allowedDomains: ["boi.ng"],
    pollingIntervalMinutes: 1440,
    reliability: "official_primary",
    config: {},
  };

  const LISTING = `<html><body>
    <a href="${BOI_MSMES_URL}">MSME Financing</a>
    <a href="${BOI_ADAPTATION_URL}">Adaptation Fund</a>
    <a href="${BOI_NEWS_URL}">BOI Sustainability Conference Calls for Partnerships</a>
    <a href="${BOI_SECTOR_URL}">Agro Processing</a>
  </body></html>`;

  it("follows the programme link and never fetches hubs, news or sector shells", async () => {
    const sourceId = await registerSourceFixture(BOI_SOURCE);
    // The fetcher throws for any URL it was not given, so a news, hub or sector
    // fetch would fail the run rather than pass silently.
    const result = await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          [BOI_LISTING_URL]: page(LISTING, BOI_LISTING_URL),
          [BOI_ADAPTATION_URL]: page(
            fixture("boi-adaptation-fund.html"),
            BOI_ADAPTATION_URL,
          ),
        }),
      },
    );

    expect(result.status).toBe("succeeded");
    // The page states two concurrent REOIs, each with its own heading, so it
    // becomes two records — not one record that mixes both calls (R-192).
    expect(result.counts.draftCount).toBe(2);

    const errors = await getDatabase()
      .select()
      .from(discoveryRunErrors)
      .where(eq(discoveryRunErrors.runId, result.run.id));
    const filtered = errors
      .filter((row) => row.code === "link_filtered")
      .map((row) => row.url);
    expect(filtered).toEqual(
      expect.arrayContaining([BOI_MSMES_URL, BOI_NEWS_URL, BOI_SECTOR_URL]),
    );

    const candidates = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.sourceId, sourceId));
    // Both calls live on the same page, so the canonical URL is the page's;
    // the section key is what tells them apart.
    expect(candidates).toHaveLength(2);
    expect(
      candidates.every(
        (row) => row.canonicalUrl === BOI_ADAPTATION_URL.replace(/\/$/, ""),
      ),
    ).toBe(true);
    expect(new Set(candidates.map((row) => row.sectionKey)).size).toBe(2);
    expect(candidates.map((row) => row.sectionLabel)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Executing Entity 1 (EE1)"),
        expect.stringContaining("Executing Entity 2 (EE2)"),
      ]),
    );

    const drafts = await getDatabase()
      .select()
      .from(opportunities)
      .orderBy(asc(opportunities.title));
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.title).toContain("Executing Entity 1 (EE1)");
    expect(drafts[1]?.title).toContain("Executing Entity 2 (EE2)");
    // Each record cites the page it came from, with its own call recorded.
    for (const draft of drafts) {
      const [source] = await getDatabase()
        .select()
        .from(opportunitySources)
        .where(eq(opportunitySources.opportunityId, draft.id));
      expect(source?.canonicalUrl).toBe(BOI_ADAPTATION_URL.replace(/\/$/, ""));
      expect(source?.sectionKey).toBeTruthy();
    }
  });

  it("re-ingests the same page without duplicating either call", async () => {
    const sourceId = await registerSourceFixture(BOI_SOURCE);
    const fetcher = fetcherFor({
      [BOI_LISTING_URL]: page(LISTING, BOI_LISTING_URL),
      [BOI_ADAPTATION_URL]: page(fixture("boi-adaptation-fund.html"), BOI_ADAPTATION_URL),
    });
    const source = await sourceFor(sourceId);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      {
        fetcher,
      },
    );
    const second = await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      { fetcher },
    );

    expect(second.counts.draftCount).toBe(0);
    expect(second.counts.duplicateCount).toBe(2);
    const drafts = await getDatabase().select().from(opportunities);
    expect(drafts).toHaveLength(2);
    const candidates = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.sourceId, sourceId));
    expect(candidates).toHaveLength(2);
    // Re-observation marks each candidate as a duplicate of its own record; it
    // never merges the two calls or creates a third.
    expect(candidates.every((row) => row.status === "duplicate")).toBe(true);
  });

  it("keeps each call's evidence inside its own section", async () => {
    const sourceId = await registerSourceFixture(BOI_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          [BOI_LISTING_URL]: page(LISTING, BOI_LISTING_URL),
          [BOI_ADAPTATION_URL]: page(
            fixture("boi-adaptation-fund.html"),
            BOI_ADAPTATION_URL,
          ),
        }),
      },
    );

    const drafts = await getDatabase()
      .select()
      .from(opportunities)
      .orderBy(asc(opportunities.title));
    const [first, second] = drafts;
    expect(first?.title).toContain("Executing Entity 1 (EE1)");
    expect(second?.title).toContain("Executing Entity 2 (EE2)");

    const claimsFor = async (id: string) =>
      (
        await getDatabase()
          .select()
          .from(opportunityEvidence)
          .where(eq(opportunityEvidence.opportunityId, id))
      )
        .map((row) => row.excerpt ?? "")
        .join(" ");

    const firstClaims = await claimsFor(first!.id);
    const secondClaims = await claimsFor(second!.id);
    expect(firstClaims).not.toContain("independently verify");
    expect(secondClaims).not.toContain("pipeline development");
    // Both cite the page; neither invents a per-call award the page never stated.
    expect(firstClaims.length).toBeGreaterThan(0);
    expect(secondClaims.length).toBeGreaterThan(0);
  });

  it("refuses a category hub as a listing instead of drafting one page of many products", async () => {
    const sourceId = await registerSourceFixture({
      ...BOI_SOURCE,
      baseUrl: BOI_MSMES_URL,
      strategy: "single_page",
    });
    const result = await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          [BOI_MSMES_URL]: page(fixture("boi-msmes.html"), BOI_MSMES_URL),
        }),
      },
    );

    expect(result.counts.draftCount).toBe(0);
    const errors = await getDatabase()
      .select()
      .from(discoveryRunErrors)
      .where(eq(discoveryRunErrors.runId, result.run.id));
    expect(errors.map((row) => row.code)).toContain("page_type_listing");
    const rows = await getDatabase().select().from(opportunities);
    expect(rows).toHaveLength(0);
  });

  it("records the instrument the page states, with its components", async () => {
    const sourceId = await registerSourceFixture(BOI_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          [BOI_LISTING_URL]: page(LISTING, BOI_LISTING_URL),
          [BOI_ADAPTATION_URL]: page(
            fixture("boi-adaptation-fund.html"),
            BOI_ADAPTATION_URL,
          ),
        }),
      },
    );
    const [candidate] = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(
        and(
          eq(discoveryCandidates.sourceId, sourceId),
          eq(discoveryCandidates.canonicalUrl, BOI_ADAPTATION_URL.replace(/\/$/, "")),
        ),
      );
    const extracted = candidate?.extracted as {
      funding?: { instrument?: { components?: { instrument: string }[] } };
      quality?: { passed?: boolean };
    };
    const instruments = extracted.funding?.instrument?.components?.map(
      (component) => component.instrument,
    );
    // The facility is "partially repayable" and names "Large Grants"; both are kept.
    expect(instruments).toEqual(expect.arrayContaining(["loan", "grant"]));
    expect(extracted.quality?.passed).toBe(true);
  });

  it("creates no funding rows when the page states no amount", async () => {
    const sourceId = await registerSourceFixture(BOI_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          [BOI_LISTING_URL]: page(LISTING, BOI_LISTING_URL),
          [BOI_ADAPTATION_URL]: page(
            fixture("boi-adaptation-fund.html"),
            BOI_ADAPTATION_URL,
          ),
        }),
      },
    );
    const rows = await getDatabase().select().from(opportunityFundingAmounts);
    expect(rows).toHaveLength(0);
  });
});

describe("sources without a publisher rule", () => {
  it("keep the generic pipeline", async () => {
    const input: DiscoverySourceInput = {
      ...LSETF_SOURCE,
      slug: "example-foundation",
      name: "Example Foundation",
      baseUrl: "https://example.org/grants",
      allowedDomains: ["example.org"],
      strategy: "single_page",
    };
    const sourceId = await registerSourceFixture(input);
    const html = `<html><head><title>Community Grant | Example Foundation</title></head>
      <body><h1>Community Grant</h1>
      <p>Grants of NGN 2,000,000 are available to registered Nigerian clinics. Applications close on 30 June 2027.</p>
      </body></html>`;
    const result = await runSource(
      getDatabase(),
      systemContext("discovery"),
      await sourceFor(sourceId),
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          "https://example.org/grants": page(html, "https://example.org/grants"),
        }),
      },
    );
    expect(result.counts.draftCount).toBe(1);
    const rows = await getDatabase().select().from(opportunityFundingAmounts);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.tierLabel).toBeNull();
  });
});
