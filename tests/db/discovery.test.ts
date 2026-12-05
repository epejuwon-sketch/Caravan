import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  discoveryCandidateChanges,
  discoveryCandidates,
  discoveryRuns,
  discoverySources,
  opportunities,
  opportunityEvidence,
  opportunitySources,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { importCuratedOpportunities } from "@/modules/discovery/import/curated";
import { runSource } from "@/modules/discovery/ingestion/pipeline";
import * as discoveryRepo from "@/modules/discovery/repositories";
import { findSourceById, registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";

import {
  captureError,
  makePublishedOpportunity,
  makeReviewer,
  makeUser,
  truncateRegistry,
} from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");
const DISCOVERY = systemContext("discovery");

const SOURCE_INPUT: DiscoverySourceInput = {
  slug: "example-foundation",
  name: "Example Foundation",
  category: "foundation",
  baseUrl: "https://example.org/grants",
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "listing_page",
  allowedDomains: ["example.org"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

const LISTING = `<html><body>
  <a href="/grants/women">Women in Tech Grant</a>
  <a href="/grants/health">Rural Health Equipment Fund</a>
</body></html>`;

const WOMEN_PAGE = `<!doctype html><html><head>
  <title>Women in Tech Grant | Example Foundation</title>
  <meta property="og:site_name" content="Example Foundation">
  <meta property="og:description" content="A grant of up to ₦5,000,000 for women-led startups in Nigeria.">
</head><body>
  <p>Applications close on 31 March 2027.</p>
  <p>Eligible applicants: startups and small businesses registered in Nigeria.</p>
  <a href="/apply">Apply now</a>
</body></html>`;

const HEALTH_PAGE = `<!doctype html><html><head>
  <title>Rural Health Equipment Fund | Example Foundation</title>
  <meta property="og:site_name" content="Example Foundation">
  <meta property="og:description" content="Equipment funding for hospitals and clinics in Nigeria.">
</head><body>
  <p>Applications close on 30 April 2027.</p>
</body></html>`;

function page(body: string, status = 200): FetchResult {
  return {
    requestedUrl: "https://example.org/",
    finalUrl: "https://example.org/",
    status,
    contentType: "text/html; charset=utf-8",
    body,
    bytes: body.length,
    redirects: [],
    retrievedAt: new Date("2026-06-01T12:00:00Z"),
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

function standardPages(womenPage = WOMEN_PAGE): Record<string, FetchResult | Error> {
  return {
    "https://example.org/grants": page(LISTING),
    "https://example.org/grants/women": page(womenPage),
    "https://example.org/grants/health": page(HEALTH_PAGE),
  };
}

async function register(): Promise<Awaited<ReturnType<typeof registerSource>>> {
  const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
  await activateSource(source.id);
  return (await findSourceById(getDatabase(), ADMIN, source.id)) ?? source;
}

async function count(
  table: "opportunities" | "discovery_candidates" | "discovery_runs",
): Promise<number> {
  const rows = await getSqlClient()<
    { count: string }[]
  >`select count(*)::text from ${getSqlClient()(table)}`;
  return Number(rows[0]?.count ?? "0");
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("source registry", () => {
  it("lets an administrator register a source with a domain allow-list", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    expect(source.slug).toBe("example-foundation");
    expect(source.allowedDomains).toEqual(["example.org"]);
    // Registration is not activation: a new source waits for a review.
    expect(source.status).toBe("discovered");
  });

  it("refuses registration from the discovery context", async () => {
    const error = await captureError(
      registerSource(getDatabase(), DISCOVERY, { ...SOURCE_INPUT, slug: "sneaky" }),
    );
    // A denied internal context is reported as missing, never as forbidden.
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses a source whose URL is outside its own allow-list", async () => {
    const error = await captureError(
      registerSource(getDatabase(), ADMIN, {
        ...SOURCE_INPUT,
        slug: "outside",
        baseUrl: "https://other.example.net/grants",
      }),
    );
    expect(error).toMatchObject({ code: "BAD_REQUEST" });
  });

  it("refuses a plain http source", async () => {
    const error = await captureError(
      registerSource(getDatabase(), ADMIN, {
        ...SOURCE_INPUT,
        slug: "insecure",
        baseUrl: "http://example.org/grants",
      }),
    );
    expect(error).not.toBeNull();
  });

  it("refuses to retire a source from the discovery context", async () => {
    const source = await register();
    const error = await captureError(
      discoveryRepo.setSourceStatus(getDatabase(), DISCOVERY, source.id, "retired"),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("ingestion", () => {
  it("does not turn an off-domain listing link into an opportunity", async () => {
    const source = await register();
    const listing = `<html><body>
      <a href="/grants/women">Women in Tech Grant</a>
      <a href="https://elsewhere.example.net/funding-user-feedback">feedback</a>
    </body></html>`;

    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          "https://example.org/grants": page(listing),
          "https://example.org/grants/women": page(WOMEN_PAGE),
        }),
      },
    );

    expect(result.counts).toMatchObject({
      retrievedCount: 1,
      extractedCount: 1,
      draftCount: 1,
      failedCount: 0,
      rejectedCount: 1,
    });
    // A refused link is a policy decision, not a source failure.
    expect(result.status).toBe("succeeded");

    const drafts = await getDatabase().select().from(opportunities);
    expect(drafts).toHaveLength(1);
    const candidates = await getDatabase().select().from(discoveryCandidates);
    expect(candidates.map((row) => row.canonicalUrl)).not.toContain(
      "https://elsewhere.example.net/funding-user-feedback",
    );
  });

  it("fetches the approved listing URL instead of the publisher's home page", async () => {
    const db = getDatabase();
    const source = await register();
    await db
      .update(discoverySources)
      .set({
        baseUrl: "https://example.org/",
        opportunitiesUrl: "https://example.org/grants",
      })
      .where(eq(discoverySources.id, source.id));

    const requested: string[] = [];
    const result = await runSource(
      db,
      DISCOVERY,
      {
        ...source,
        baseUrl: "https://example.org/",
        opportunitiesUrl: "https://example.org/grants",
      },
      { trigger: "manual" },
      {
        fetcher: {
          async fetch(url) {
            requested.push(url);
            const entry = standardPages()[url];
            if (!entry) throw new Error(`Unexpected fetch: ${url}`);
            if (entry instanceof Error) throw entry;
            return { ...entry, requestedUrl: url, finalUrl: url };
          },
        },
      },
    );

    expect(requested[0]).toBe("https://example.org/grants");
    expect(result.status).toBe("succeeded");
  });

  it("refuses a listing URL outside the allow-list", async () => {
    const db = getDatabase();
    const source = await register();
    await db
      .update(discoverySources)
      .set({ opportunitiesUrl: "https://elsewhere.example.net/grants" })
      .where(eq(discoverySources.id, source.id));

    const result = await runSource(
      db,
      DISCOVERY,
      { ...source, opportunitiesUrl: "https://elsewhere.example.net/grants" },
      { trigger: "manual" },
      {
        fetcher: {
          async fetch(url) {
            throw new Error(`Unexpected fetch: ${url}`);
          },
        },
      },
    );

    expect(result.status).toBe("failed");
    expect(result.counts.retrievedCount).toBe(0);
  });

  it("creates drafts with a pending source and unaccepted claims", async () => {
    const source = await register();
    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(standardPages()) },
    );

    expect(result.status).toBe("succeeded");
    expect(result.counts).toMatchObject({
      retrievedCount: 2,
      extractedCount: 2,
      draftCount: 2,
      failedCount: 0,
    });
    // Provenance: the run records which connector and version produced it.
    expect(result.run.connectorId).toBe("html");
    expect(result.run.connectorVersion).toBe("1.0.0");

    const db = getDatabase();
    const drafts = await db.select().from(opportunities);
    expect(drafts).toHaveLength(2);
    for (const draft of drafts) {
      expect(draft.status).toBe("draft");
      const sources = await db
        .select()
        .from(opportunitySources)
        .where(eq(opportunitySources.opportunityId, draft.id));
      expect(sources).toHaveLength(1);
      expect(sources[0]?.status).toBe("pending");
      expect(sources[0]?.canonicalUrl).toBeTruthy();

      const claims = await db
        .select()
        .from(opportunityEvidence)
        .where(eq(opportunityEvidence.opportunityId, draft.id));
      expect(claims.length).toBeGreaterThan(0);
    }

    const candidates = await db.select().from(discoveryCandidates);
    expect(candidates).toHaveLength(2);
    expect(candidates.every((candidate) => candidate.status === "ingested")).toBe(true);
    expect(candidates.every((candidate) => candidate.opportunityId !== null)).toBe(true);

    const [run] = await db.select().from(discoveryRuns);
    expect(run?.status).toBe("succeeded");
    expect(run?.initiatedBy).toBe("discovery");
    expect(run?.finishedAt).not.toBeNull();
  });

  it("stores the stated deadline, amount and eligibility on the draft", async () => {
    const source = await register();
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(standardPages()) },
    );

    const [draft] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "Women in Tech Grant"));

    expect(draft?.closesAt?.toISOString()).toBe("2027-03-31T23:59:59.000Z");
    expect(draft?.fundingMaxMinor).toBe(500_000_000);
    expect(draft?.currencyCode).toBe("NGN");
    expect(draft?.fundingStructure).toBe("grant");
    expect(draft?.applicationUrl).toBe("https://example.org/apply");
    expect(draft?.informationUrl).toContain("https://example.org/grants/women");
  });

  it("does not create a second draft when the same source is ingested again", async () => {
    const source = await register();
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(standardPages()) },
    );
    const second = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(standardPages()) },
    );

    expect(second.counts.draftCount).toBe(0);
    expect(second.counts.duplicateCount).toBe(2);
    expect(await count("opportunities")).toBe(2);
    expect(await count("discovery_candidates")).toBe(2);

    const candidates = await getDatabase().select().from(discoveryCandidates);
    expect(candidates.every((candidate) => candidate.status === "duplicate")).toBe(true);

    const matches = await discoveryRepo.listMatches(getDatabase(), ADMIN, {
      status: "pending_review",
    });
    const exact = matches.filter((match) => match.method === "canonical_url");
    expect(exact).toHaveLength(2);
    expect(exact.every((match) => match.scoreBasisPoints === 1000)).toBe(true);
  });

  it("records a changed source without rewriting the earlier observation", async () => {
    const source = await register();
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(standardPages()) },
    );

    const changed = WOMEN_PAGE.replace("31 March 2027", "15 September 2027");
    const second = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(standardPages(changed)) },
    );

    expect(second.counts.changedCount).toBe(1);
    expect(second.counts.draftCount).toBe(0);

    const [candidate] = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.title, "Women in Tech Grant"));
    const changes = await getDatabase()
      .select()
      .from(discoveryCandidateChanges)
      .where(eq(discoveryCandidateChanges.candidateId, candidate!.id));

    expect(changes).toHaveLength(1);
    expect(changes[0]?.changedFields).toContain("deadline.value");
    const previous = changes[0]?.previousValues as Record<string, unknown>;
    const current = changes[0]?.currentValues as Record<string, unknown>;
    expect(previous["deadline.value"]).toBe("2027-03-31");
    expect(current["deadline.value"]).toBe("2027-09-15");
  });

  it("treats a discovered programme as a duplicate of an existing record", async () => {
    await makePublishedOpportunity({
      title: "Women in Tech Grant",
      provider: {
        officialName: "Example Foundation",
        slug: "example-foundation-existing",
      },
      reviewerEmail: "reviewer@example.com",
    });

    const source = await register();
    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual", maxDocuments: 1 },
      {
        fetcher: fetcherFor({
          "https://example.org/grants": page(
            `<html><body><a href="/grants/women">Women in Tech Grant</a></body></html>`,
          ),
          "https://example.org/grants/women": page(WOMEN_PAGE),
        }),
      },
    );

    expect(result.counts.draftCount).toBe(0);
    expect(result.counts.duplicateCount).toBe(1);
    expect(await count("opportunities")).toBe(1);
  });

  it("records a failed retrieval and creates nothing", async () => {
    const source = await register();
    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor({ "https://example.org/grants": page("missing", 404) }) },
    );

    expect(result.status).toBe("failed");
    expect(await count("opportunities")).toBe(0);
    expect(await count("discovery_candidates")).toBe(0);
    const errors = await discoveryRepo.listRunErrors(getDatabase(), ADMIN, result.run.id);
    expect(errors[0]?.code).toBe("http_error");
  });

  it("reports a partial run when one detail page cannot be fetched", async () => {
    const source = await register();
    const pages = standardPages();
    pages["https://example.org/grants/health"] = new Error("network down");

    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcherFor(pages) },
    );

    expect(result.status).toBe("partial");
    expect(result.counts.draftCount).toBe(1);
    expect(result.counts.failedCount).toBe(1);
  });

  it("does not write candidates or drafts in a dry run", async () => {
    const source = await register();
    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual", dryRun: true },
      { fetcher: fetcherFor(standardPages()) },
    );

    expect(result.counts.extractedCount).toBe(2);
    expect(result.counts.draftCount).toBe(0);
    expect(await count("opportunities")).toBe(0);
    expect(await count("discovery_candidates")).toBe(0);
  });
});

describe("run bookkeeping", () => {
  it("reclaims a run abandoned by a dead process instead of blocking the source", async () => {
    const source = await register();
    const db = getDatabase();
    const [abandoned] = await db
      .insert(discoveryRuns)
      .values({
        sourceId: source.id,
        trigger: "manual",
        status: "running",
        initiatedBy: "background_job",
        startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      })
      .returning();

    const run = await discoveryRepo.startRun(db, DISCOVERY, {
      sourceId: source.id,
      trigger: "manual",
    });

    const [reclaimed] = await db
      .select()
      .from(discoveryRuns)
      .where(eq(discoveryRuns.id, abandoned!.id));
    expect(reclaimed?.status).toBe("failed");
    expect(reclaimed?.errorSummary).toMatch(/abandoned/i);
    expect(reclaimed?.finishedAt).toBeInstanceOf(Date);
    expect(run.status).toBe("running");
  });

  it("refuses a second run while a fresh one is active", async () => {
    const source = await register();
    await discoveryRepo.startRun(getDatabase(), DISCOVERY, {
      sourceId: source.id,
      trigger: "manual",
    });

    const error = (await captureError(
      discoveryRepo.startRun(getDatabase(), DISCOVERY, {
        sourceId: source.id,
        trigger: "manual",
      }),
    )) as { code?: string };

    expect(error.code).toBe("CONFLICT");
  });
});

describe("curated import", () => {
  const CSV = `title,url,provider,summary,deadline,amount,currency,countries,applicantTypes,categories,applicationUrl
Community Grant,https://example.org/grants/community,Example Foundation,A grant for community enterprises.,2027-06-30,2000000,NGN,NG,ngos,grants,https://example.org/grants/community/apply
Broken Row,not-a-url,,,,,,,,,`;

  it("imports valid rows as drafts with pending evidence", async () => {
    const source = await register();
    const result = await importCuratedOpportunities(getDatabase(), DISCOVERY, {
      sourceSlug: source.slug,
      format: "csv",
      content: CSV,
    });

    expect(result.status).toBe("partial");
    expect(result.counts).toMatchObject({
      retrievedCount: 2,
      extractedCount: 1,
      draftCount: 1,
      failedCount: 1,
    });
    expect(result.rowErrors[0]?.row).toBe(2);

    const [draft] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "Community Grant"));
    expect(draft?.status).toBe("draft");
    expect(draft?.currencyCode).toBe("NGN");
    expect(draft?.fixedAwardMinor).toBe(200_000_000);

    const sources = await getDatabase()
      .select()
      .from(opportunitySources)
      .where(eq(opportunitySources.opportunityId, draft!.id));
    expect(sources[0]?.status).toBe("pending");

    const [candidate] = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.opportunityId, draft!.id));
    expect(candidate?.extractionMethod).toBe("curated_import");
  });

  it("imports JSON rows and is idempotent", async () => {
    const source = await register();
    const content = JSON.stringify([
      {
        title: "Health Equipment Grant",
        url: "https://example.org/grants/health",
        provider: "Example Foundation",
        summary: "Equipment funding for hospitals.",
        deadline: "2027-05-31",
        amount: "5000000",
        currency: "NGN",
        countries: "NG",
      },
    ]);

    const first = await importCuratedOpportunities(getDatabase(), DISCOVERY, {
      sourceSlug: source.slug,
      format: "json",
      content,
    });
    expect(first.counts.draftCount).toBe(1);

    const second = await importCuratedOpportunities(getDatabase(), DISCOVERY, {
      sourceSlug: source.slug,
      format: "json",
      content,
    });
    expect(second.counts.draftCount).toBe(0);
    expect(second.counts.duplicateCount).toBe(1);
    expect(await count("opportunities")).toBe(1);
  });

  it("refuses an import from a user actor", async () => {
    const source = await register();
    const user = {
      userId: "00000000-0000-0000-0000-000000000009",
      email: "user@example.com",
    };
    const error = await captureError(
      importCuratedOpportunities(getDatabase(), user as never, {
        sourceSlug: source.slug,
        format: "json",
        content: "[]",
      }),
    );
    expect(error).not.toBeNull();
  });
});
