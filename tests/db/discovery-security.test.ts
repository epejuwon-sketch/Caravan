import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  discoveryCandidateChanges,
  discoveryCandidates,
  discoveryRuns,
  opportunities,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { runSource } from "@/modules/discovery/ingestion/pipeline";
import * as discoveryRepo from "@/modules/discovery/repositories";
import { registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";

import { captureError, makeReviewer, truncateRegistry } from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");
const DISCOVERY = systemContext("discovery");

const SOURCE_INPUT: DiscoverySourceInput = {
  slug: "security-source",
  name: "Security Foundation",
  category: "foundation",
  baseUrl: "https://secure.example.org/grants",
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "single_page",
  allowedDomains: ["secure.example.org"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

const PAGE = `<!doctype html><html><head>
  <title>Community Enterprise Grant | Security Foundation</title>
  <meta property="og:site_name" content="Security Foundation">
  <meta property="og:description" content="A grant of up to ₦2,000,000 for community enterprises in Nigeria.">
</head><body><p>Applications close on 30 June 2027.</p></body></html>`;

function fetcher(body = PAGE, status = 200): Fetcher {
  return {
    async fetch(url): Promise<FetchResult> {
      return {
        requestedUrl: url,
        finalUrl: url,
        status,
        contentType: "text/html",
        body,
        bytes: body.length,
        redirects: [],
        retrievedAt: new Date("2026-06-01T12:00:00Z"),
        attempts: 1,
      };
    },
  };
}

async function seedDraft() {
  const db = getDatabase();
  const provider = await repo.createProvider(db, DISCOVERY, {
    slug: "security-foundation",
    officialName: "Security Foundation",
    providerTypeSlug: "foundation",
    officialWebsiteUrl: "https://secure.example.org/",
    countryCode: "NG",
  });
  const draft = await repo.createOpportunity(db, DISCOVERY, {
    slug: "security-draft",
    title: "Community Enterprise Grant",
    summary: "A grant for community enterprises.",
    description: "A grant for community enterprises in Nigeria.",
    providerId: provider.id,
    opportunityType: "grant",
    closesAt: new Date("2027-06-30T23:59:59Z"),
  });
  const source = await repo.addSource(db, DISCOVERY, {
    opportunityId: draft.id,
    sourceUrl: "https://secure.example.org/grants/community",
    sourceTitle: "Community Enterprise Grant",
    sourceType: "provider_page",
  });
  return { provider, draft, source };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("discovery authorisation boundary", () => {
  it("may create an unverified provider, a draft, a pending source and a claim", async () => {
    const { provider, draft, source } = await seedDraft();
    expect(provider.verificationStatus).toBe("unverified");
    expect(draft.status).toBe("draft");
    expect(source.status).toBe("pending");

    const claim = await repo.addEvidenceClaim(getDatabase(), DISCOVERY, {
      opportunityId: draft.id,
      sourceId: source.id,
      claim: "deadline",
      valueText: "2027-06-30",
    });
    expect(claim.claim).toBe("deadline");
  });

  it("cannot assert a provider verification status", async () => {
    const error = await captureError(
      repo.createProvider(getDatabase(), DISCOVERY, {
        slug: "self-verified",
        officialName: "Self Verified Ltd",
        providerTypeSlug: "foundation",
        officialWebsiteUrl: "https://self.example.org/",
        verificationStatus: "verified",
      }),
    );
    expect(error).toMatchObject({ code: "FORBIDDEN" });
  });

  it("cannot accept evidence", async () => {
    const { source } = await seedDraft();
    const reviewerId = await makeReviewer();
    const error = await captureError(
      repo.acceptSource(getDatabase(), DISCOVERY, {
        sourceId: source.id,
        reviewerUserId: reviewerId,
      }),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });

    const accepted = await repo.acceptSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
      note: "Checked the official page.",
    });
    expect(accepted.status).toBe("accepted");
  });

  it("cannot verify or publish an opportunity", async () => {
    const { draft } = await seedDraft();
    const error = await captureError(
      repo.transitionOpportunityStatus(getDatabase(), DISCOVERY, {
        opportunityId: draft.id,
        toStatus: "verified",
        actorType: "system",
        reason: "discovery",
      }),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });
    expect(
      await repo.findPublishedOpportunityBySlug(getDatabase(), draft.slug),
    ).toBeUndefined();
  });

  it("cannot update a draft", async () => {
    const { draft } = await seedDraft();
    const error = await captureError(
      repo.updateOpportunityDraft(getDatabase(), DISCOVERY, draft.id, {
        title: "Rewritten",
      }),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });

  it("cannot update a provider", async () => {
    const { provider } = await seedDraft();
    const error = await captureError(
      repo.updateProvider(getDatabase(), DISCOVERY, provider.id, {
        officialName: "Rewritten",
      }),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });

  it("cannot read internal evidence", async () => {
    const { draft } = await seedDraft();
    const error = await captureError(
      repo.listEvidenceClaims(getDatabase(), DISCOVERY, draft.id),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });

  it("cannot record a source check", async () => {
    const { source } = await seedDraft();
    const error = await captureError(
      repo.recordSourceCheck(getDatabase(), DISCOVERY, {
        sourceId: source.id,
        outcome: "changed",
      }),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });

  it("cannot resolve a duplicate match", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );

    const [match] = await discoveryRepo.listMatches(getDatabase(), ADMIN, {
      status: "pending_review",
    });
    const error = await captureError(
      discoveryRepo.resolveMatch(getDatabase(), DISCOVERY, {
        matchId: match!.id,
        status: "confirmed_duplicate",
      }),
    );
    expect(error).toMatchObject({ code: "NOT_FOUND" });

    const resolved = await discoveryRepo.resolveMatch(getDatabase(), ADMIN, {
      matchId: match!.id,
      status: "confirmed_duplicate",
      note: "Same canonical URL.",
    });
    expect(resolved.resolvedAt).not.toBeNull();
  });
});

describe("run coordination", () => {
  it("refuses a second live run for the same source", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    const first = await discoveryRepo.startRun(getDatabase(), DISCOVERY, {
      sourceId: source.id,
      trigger: "manual",
    });
    const error = await captureError(
      discoveryRepo.startRun(getDatabase(), DISCOVERY, {
        sourceId: source.id,
        trigger: "manual",
      }),
    );
    expect(error).toMatchObject({ code: "CONFLICT" });

    await discoveryRepo.finishRun(getDatabase(), DISCOVERY, {
      runId: first.id,
      status: "cancelled",
      counts: {
        retrievedCount: 0,
        extractedCount: 0,
        failedCount: 0,
        duplicateCount: 0,
        draftCount: 0,
        changedCount: 0,
        rejectedCount: 0,
      },
    });
  });

  it("reaps a run that was abandoned", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    const run = await discoveryRepo.startRun(getDatabase(), DISCOVERY, {
      sourceId: source.id,
      trigger: "schedule",
    });

    const reaped = await discoveryRepo.reapStaleRuns(getDatabase(), ADMIN, {
      olderThanMinutes: 0,
      now: new Date(Date.now() + 5_000),
    });
    expect(reaped).toBe(1);

    const stored = await discoveryRepo.getRun(getDatabase(), ADMIN, run.id);
    expect(stored?.status).toBe("failed");
    expect(stored?.errorSummary).toContain("time limit");
  });

  it("refuses a run started by a user actor", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    const user = {
      userId: "00000000-0000-0000-0000-000000000009",
      email: "user@example.com",
    };
    const error = await captureError(
      discoveryRepo.startRun(getDatabase(), user as never, {
        sourceId: source.id,
        trigger: "manual",
      }),
    );
    expect(error).not.toBeNull();
  });
});

describe("observation immutability", () => {
  it("keeps the change log append-only", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher(PAGE.replace("30 June 2027", "31 July 2027")) },
    );

    const [change] = await getDatabase().select().from(discoveryCandidateChanges);
    expect(change).toBeDefined();

    const error = await captureError(
      getSqlClient().unsafe(
        `update discovery_candidate_changes set changed_fields = '{x}' where id = $1`,
        [change!.id],
      ),
    );
    expect((error as { code?: string }).code).toBe("55000");

    const deleteError = await captureError(
      getSqlClient().unsafe(`delete from discovery_candidate_changes where id = $1`, [
        change!.id,
      ]),
    );
    expect((deleteError as { code?: string }).code).toBe("55000");
  });

  it("never publishes a discovery draft", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    expect(result.counts.draftCount).toBe(1);

    const [draft] = await getDatabase().select().from(opportunities);
    expect(draft?.status).toBe("draft");
    expect(draft?.publishedAt).toBeNull();

    const runs = await getDatabase().select().from(discoveryRuns);
    expect(runs.every((run) => run.initiatedBy === "discovery")).toBe(true);

    const candidates = await getDatabase().select().from(discoveryCandidates);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.opportunityId).toBe(draft?.id);
    expect(
      (
        await getSqlClient().unsafe(`select status from opportunities where id = $1`, [
          draft!.id,
        ])
      )[0]?.status,
    ).toBe("draft");
  });
});

describe("candidate isolation", () => {
  it("keeps one candidate row per source and canonical URL", async () => {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );

    const rows = await getDatabase()
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.sourceId, source.id));
    expect(rows).toHaveLength(1);
  });
});
