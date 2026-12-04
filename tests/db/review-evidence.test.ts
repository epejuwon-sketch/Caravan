import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import * as reviewRepo from "@/modules/database/repositories/review";
import { opportunities } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { runSource } from "@/modules/discovery/ingestion/pipeline";
import * as discoveryRepo from "@/modules/discovery/repositories";
import { registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";
import {
  detectConflicts,
  decideEvidence,
  resolveConflict,
} from "@/modules/review/evidence";
import { resolveDuplicate } from "@/modules/review/duplicates";
import { verifyOpportunity } from "@/modules/review/verification";
import { eq } from "drizzle-orm";

import { activateSource } from "./source-helpers";
import { captureError, truncateRegistry } from "./registry-helpers";
import { countAudit, fullChecklist, makeReviewableOpportunity } from "./review-helpers";

const ADMIN = systemContext("admin_console");
const DISCOVERY = systemContext("discovery");

const SOURCE_INPUT: DiscoverySourceInput = {
  slug: "review-source",
  name: "Review Foundation",
  category: "foundation",
  baseUrl: "https://review.example.org/grants",
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "listing_page",
  allowedDomains: ["review.example.org"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

const LISTING = `<html><body>
  <a href="/grants/one">Community Grant</a>
  <a href="/grants/two">Youth Grant</a>
</body></html>`;

const PAGE = `<!doctype html><html><head>
  <title>Community Grant | Review Foundation</title>
  <meta property="og:site_name" content="Review Foundation">
  <meta property="og:description" content="A grant of up to 2,000,000 naira for community organisations.">
</head><body>
  <p>Applications close on 31 March 2027.</p>
  <p>Eligible applicants: registered non-profits in Nigeria.</p>
  <a href="/apply">Apply now</a>
</body></html>`;

function page(body: string): FetchResult {
  return {
    requestedUrl: "https://review.example.org/grants",
    finalUrl: "https://review.example.org/grants",
    status: 200,
    contentType: "text/html; charset=utf-8",
    body,
    bytes: body.length,
    redirects: [],
    retrievedAt: new Date("2026-06-01T12:00:00Z"),
    attempts: 1,
  };
}

const PAGE_TWO = PAGE.replace("Community Grant", "Youth Grant").replace(
  "31 March 2027",
  "30 April 2027",
);

function fetcher(): Fetcher {
  const pages: Record<string, FetchResult> = {
    "https://review.example.org/grants": page(LISTING),
    "https://review.example.org/grants/one": page(PAGE),
    "https://review.example.org/grants/two": page(PAGE_TWO),
  };
  return {
    async fetch(url) {
      const result = pages[url];
      if (!result) throw new Error(`Unexpected fetch: ${url}`);
      return { ...result, requestedUrl: url, finalUrl: url };
    },
  };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("claim decisions", () => {
  it("accepts a claim that carries source text and records the decision", async () => {
    const setup = await makeReviewableOpportunity({ slug: "claim-decision" });
    const evidenceId = setup.evidenceIds.deadline!;

    const rows = await getSqlClient().unsafe<{ status: string }[]>(
      `select status::text from opportunity_evidence where id = $1`,
      [evidenceId],
    );
    expect(rows[0]?.status).toBe("accepted");
    expect(await countAudit("evidence.accept")).toBeGreaterThanOrEqual(1);

    const decisions = await getSqlClient().unsafe<{ decision: string }[]>(
      `select decision::text from evidence_decisions where evidence_id = $1`,
      [evidenceId],
    );
    expect(decisions[0]?.decision).toBe("accept");
  });

  it("refuses to accept a bare link as evidence", async () => {
    const setup = await makeReviewableOpportunity({ slug: "bare-link" });
    const claim = await repo.addEvidenceClaim(getDatabase(), ADMIN, {
      opportunityId: setup.opportunityId,
      sourceId: setup.sourceId,
      claim: "application_url",
      valueText: "https://review.example.org/apply",
      excerpt: "https://review.example.org/apply",
    });

    const error = await captureError(
      decideEvidence(getDatabase(), setup.reviewer, {
        evidenceId: claim.id,
        decision: "accept",
        reason: "Looks fine to me.",
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("BAD_REQUEST");
  });

  it("rejects a claim and records why", async () => {
    const setup = await makeReviewableOpportunity({ slug: "reject-claim" });
    const claim = await repo.addEvidenceClaim(getDatabase(), ADMIN, {
      opportunityId: setup.opportunityId,
      sourceId: setup.sourceId,
      claim: "other",
      valueText: "Unclear statement",
      excerpt: "Something ambiguous appears on the page.",
    });

    const decision = await decideEvidence(getDatabase(), setup.reviewer, {
      evidenceId: claim.id,
      decision: "reject",
      reason: "The page does not support this claim.",
    });
    expect(decision.decision.decision).toBe("reject");

    const rows = await getSqlClient().unsafe<{ status: string }[]>(
      `select status::text from opportunity_evidence where id = $1`,
      [claim.id],
    );
    expect(rows[0]?.status).toBe("rejected");
  });

  it("keeps evidence decisions append-only", async () => {
    const setup = await makeReviewableOpportunity({ slug: "append-decisions" });
    const [row] = await getSqlClient().unsafe<{ id: string }[]>(
      `select id from evidence_decisions limit 1`,
    );

    const error = await captureError(
      getSqlClient().unsafe(
        `update evidence_decisions set reason = 'rewritten' where id = $1`,
        [row?.id ?? ""],
      ),
    );
    expect(error).not.toBeNull();
    expect(setup.opportunityId).toBeTruthy();
  });
});

describe("claim conflicts", () => {
  it("detects contradictory claims and blocks verification until resolved", async () => {
    const setup = await makeReviewableOpportunity({ slug: "conflict" });
    const second = await repo.addEvidenceClaim(getDatabase(), ADMIN, {
      opportunityId: setup.opportunityId,
      sourceId: setup.sourceId,
      claim: "deadline",
      valueText: "2099-02-28",
      excerpt: "A second page states the deadline is 28 February 2099.",
    });
    await decideEvidence(getDatabase(), setup.reviewer, {
      evidenceId: second.id,
      decision: "accept",
      reason: "The second page states a different date.",
    });

    const detected = await detectConflicts(
      getDatabase(),
      setup.reviewer,
      setup.opportunityId,
    );
    expect(detected.created).toBe(1);

    const conflicts = await reviewRepo.listOpenConflicts(
      getDatabase(),
      ADMIN,
      setup.opportunityId,
    );
    expect(conflicts).toHaveLength(1);

    const error = await captureError(
      verifyOpportunity(getDatabase(), setup.reviewer, {
        opportunityId: setup.opportunityId,
        checklist: fullChecklist(setup.evidenceIds),
        reason: "Ready for verification.",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");

    await resolveConflict(getDatabase(), setup.reviewer, {
      conflictId: conflicts[0]!.id,
      resolution: "accepted_primary",
      note: "The main programme page is authoritative.",
    });
    const remaining = await reviewRepo.listOpenConflicts(
      getDatabase(),
      ADMIN,
      setup.opportunityId,
    );
    expect(remaining).toHaveLength(0);
    expect(await countAudit("opportunity.conflict_resolved")).toBe(1);
  });

  it("does not flag two sources that say the same thing", async () => {
    const setup = await makeReviewableOpportunity({ slug: "agree" });
    const second = await repo.addEvidenceClaim(getDatabase(), ADMIN, {
      opportunityId: setup.opportunityId,
      sourceId: setup.sourceId,
      claim: "deadline",
      valueText: "2099-01-31",
      excerpt: "The official page states the deadline for this programme.",
    });
    await decideEvidence(getDatabase(), setup.reviewer, {
      evidenceId: second.id,
      decision: "accept",
      reason: "Same value as the existing claim.",
    });

    const detected = await detectConflicts(
      getDatabase(),
      setup.reviewer,
      setup.opportunityId,
    );
    expect(detected.created).toBe(0);
  });
});

describe("duplicate resolution", () => {
  async function makeCandidateMatch(canonicalOpportunityId: string) {
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    const result = await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    expect(result.status).toBe("succeeded");

    const [candidate] = await getSqlClient().unsafe<
      {
        id: string;
        opportunity_id: string | null;
      }[]
    >(`select id, opportunity_id from discovery_candidates limit 1`);
    if (!candidate) throw new Error("no candidate created");

    const match = await discoveryRepo.recordMatch(getDatabase(), ADMIN, {
      candidateId: candidate.id,
      matchedOpportunityId: canonicalOpportunityId,
      method: "canonical_url",
      scoreBasisPoints: 950,
      evidence: { reason: "same canonical URL" },
    });
    return { candidate, match };
  }

  it("merges the duplicate draft into the canonical record without deleting it", async () => {
    const setup = await makeReviewableOpportunity({ slug: "canonical" });
    const { candidate, match } = await makeCandidateMatch(setup.opportunityId);

    const result = await resolveDuplicate(getDatabase(), setup.reviewer, {
      matchId: match.id,
      decision: "confirmed_duplicate",
      canonicalOpportunityId: setup.opportunityId,
      reason: "Both pages describe the same programme.",
    });
    expect(result.mergedOpportunityId).toBe(candidate.opportunity_id);

    const [merged] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, candidate.opportunity_id!));
    expect(merged?.status).toBe("archived");
    expect(merged?.mergedIntoOpportunityId).toBe(setup.opportunityId);

    const [row] = await getSqlClient().unsafe<{ status: string }[]>(
      `select status from discovery_candidates where id = $1`,
      [candidate.id],
    );
    expect(row?.status).toBe("duplicate");

    const error = await captureError(
      resolveDuplicate(getDatabase(), setup.reviewer, {
        matchId: match.id,
        decision: "confirmed_duplicate",
        canonicalOpportunityId: setup.opportunityId,
        reason: "Again",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("keeps two records separate when they are not duplicates", async () => {
    const setup = await makeReviewableOpportunity({ slug: "not-duplicate" });
    const { candidate, match } = await makeCandidateMatch(setup.opportunityId);

    await resolveDuplicate(getDatabase(), setup.reviewer, {
      matchId: match.id,
      decision: "not_duplicate",
      reason: "Different programmes from the same funder.",
    });

    const [row] = await getSqlClient().unsafe<{ status: string }[]>(
      `select status from discovery_candidates where id = $1`,
      [candidate.id],
    );
    expect(row?.status).toBe("new");

    const [merged] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, candidate.opportunity_id!));
    expect(merged?.mergedIntoOpportunityId).toBeNull();
  });

  it("refuses a confirmed duplicate with no canonical record", async () => {
    const setup = await makeReviewableOpportunity({ slug: "no-canonical" });
    const source = await registerSource(getDatabase(), ADMIN, {
      ...SOURCE_INPUT,
      slug: "review-source-2",
    });
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    const candidates = await getSqlClient().unsafe<{ id: string }[]>(
      `select id from discovery_candidates order by id limit 2`,
    );
    const match = await discoveryRepo.recordMatch(getDatabase(), ADMIN, {
      candidateId: candidates[0]!.id,
      matchedCandidateId: candidates[1]!.id,
      method: "title_similarity",
      scoreBasisPoints: 400,
      evidence: {},
    });

    const error = await captureError(
      resolveDuplicate(getDatabase(), setup.reviewer, {
        matchId: match.id,
        decision: "confirmed_duplicate",
        reason: "Duplicate of something unknown.",
      }),
    );
    expect((error as AppError).code).toBe("BAD_REQUEST");
  });
});
