import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  opportunityEvidence,
  opportunitySources,
  opportunities,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { buildDataQualityReport } from "@/modules/opportunities/data-quality";
import {
  getOpportunityProvenance,
  getPublicOpportunity,
  recordEvidenceClaim,
} from "@/modules/opportunities/service";

import {
  actorFor,
  captureError,
  makeDraft,
  makeProvider,
  makePublishedOpportunity,
  makeReviewer,
  makeUser,
  SYSTEM,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

async function addSource(opportunityId: string, url: string) {
  return repo.addSource(getDatabase(), SYSTEM, {
    opportunityId,
    sourceUrl: url,
    sourceTitle: "Official page",
    sourceType: "provider_page",
    publisherName: "Test Funder",
    reliability: "official_primary",
    retrievedAt: new Date("2026-12-01T00:00:00Z"),
    lastCheckedAt: new Date("2026-12-02T00:00:00Z"),
    contentSha256: "a".repeat(64),
  });
}

describe("source provenance", () => {
  it("stores publisher, reliability, retrieval and check metadata", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "provenance" });
    const source = await addSource(draft.id, "https://funder.example.com/provenance");

    expect(source.publisherName).toBe("Test Funder");
    expect(source.reliability).toBe("official_primary");
    expect(source.status).toBe("pending");
    expect(source.retrievedAt).toBeInstanceOf(Date);
    expect(source.lastCheckedAt).toBeInstanceOf(Date);
    expect(source.contentSha256).toHaveLength(64);
  });

  it("keeps the full provenance record internal", async () => {
    const { opportunity } = await makePublishedOpportunity({ slug: "internal-only" });
    const user = actorFor(await makeUser("member@example.com"));

    const provenance = await getOpportunityProvenance(
      getDatabase(),
      SYSTEM,
      opportunity.id,
    );
    expect(provenance.opportunity.id).toBe(opportunity.id);
    expect(provenance.sources).toHaveLength(1);
    expect(provenance.history.length).toBeGreaterThan(0);

    const error = await captureError(
      getOpportunityProvenance(getDatabase(), user, opportunity.id),
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("NOT_FOUND");
  });

  it("returns a not-found error for an unknown opportunity", async () => {
    const error = await captureError(
      getOpportunityProvenance(
        getDatabase(),
        SYSTEM,
        "00000000-0000-4000-8000-000000000000",
      ),
    );
    expect((error as AppError).code).toBe("NOT_FOUND");
  });
});

describe("claim-level evidence", () => {
  it("records a claim with an excerpt and links it to the source", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "claims" });
    const source = await addSource(draft.id, "https://funder.example.com/claims");

    const claim = await recordEvidenceClaim(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceId: source.id,
      claim: "deadline",
      valueText: "31 March 2027",
      excerpt: "Applications close on 31 March 2027.",
      sourceLocation: "Deadlines section",
    });

    expect(claim.claim).toBe("deadline");
    expect(claim.status).toBe("pending");
    expect(claim.excerpt).toContain("31 March 2027");

    const claims = await repo.listEvidenceClaims(getDatabase(), SYSTEM, draft.id);
    expect(claims).toHaveLength(1);
  });

  it("rejects a claim that cites another opportunity's source", async () => {
    const provider = await makeProvider();
    const first = await makeDraft({ providerId: provider.id, slug: "first" });
    const second = await makeDraft({ providerId: provider.id, slug: "second" });
    const source = await addSource(first.id, "https://funder.example.com/first");

    const error = await captureError(
      repo.addEvidenceClaim(getDatabase(), SYSTEM, {
        opportunityId: second.id,
        sourceId: source.id,
        claim: "deadline",
        valueText: "31 March 2027",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("keeps captured evidence immutable", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "immutable" });
    const source = await addSource(draft.id, "https://funder.example.com/immutable");
    const claim = await repo.addEvidenceClaim(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceId: source.id,
      claim: "award_amount",
      valueText: "NGN 5,000,000",
    });

    const error = await captureError(
      getDatabase()
        .update(opportunityEvidence)
        .set({ valueText: "NGN 50,000,000" })
        .where(eq(opportunityEvidence.id, claim.id)),
    );

    expect(postgresErrorCode(error)).toBe("55000");
  });

  it("requires a named reviewer before evidence is accepted", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "reviewer" });
    const source = await addSource(draft.id, "https://funder.example.com/reviewer");
    const claim = await repo.addEvidenceClaim(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceId: source.id,
      claim: "deadline",
      valueText: "31 March 2027",
    });

    const error = await captureError(
      getDatabase()
        .update(opportunityEvidence)
        .set({ status: "accepted" })
        .where(eq(opportunityEvidence.id, claim.id)),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });
});

describe("public provenance", () => {
  it("shows only accepted sources on the public record", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("reviewer@example.com");
    const draft = await makeDraft({ providerId: provider.id, slug: "public-sources" });

    const accepted = await addSource(draft.id, "https://funder.example.com/accepted");
    await addSource(draft.id, "https://funder.example.com/pending");
    await repo.acceptSource(getDatabase(), SYSTEM, {
      sourceId: accepted.id,
      reviewerUserId: reviewerId,
    });

    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      toStatus: "pending_review",
      actorType: "user",
      actorUserId: reviewerId,
    });
    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      toStatus: "verified",
      actorType: "user",
      actorUserId: reviewerId,
    });
    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      toStatus: "published",
      actorType: "user",
      actorUserId: reviewerId,
    });

    const detail = await getPublicOpportunity(getDatabase(), "public-sources");
    expect(detail?.sources).toHaveLength(1);
    expect(detail?.sources[0]?.url).toBe("https://funder.example.com/accepted");
  });

  it("blocks publication without a human-accepted source", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("reviewer@example.com");
    const draft = await makeDraft({ providerId: provider.id, slug: "no-accepted" });

    await addSource(draft.id, "https://funder.example.com/proposed");
    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      toStatus: "pending_review",
      actorType: "user",
      actorUserId: reviewerId,
    });
    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      toStatus: "verified",
      actorType: "user",
      actorUserId: reviewerId,
    });

    const error = await captureError(
      repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
        opportunityId: draft.id,
        toStatus: "published",
        actorType: "user",
        actorUserId: reviewerId,
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("refreshes the opportunity's last-checked date when a source is accepted", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("reviewer@example.com");
    const draft = await makeDraft({ providerId: provider.id, slug: "freshness" });
    const source = await addSource(draft.id, "https://funder.example.com/freshness");

    expect(draft.lastSourceCheckedAt).toBeNull();

    await repo.acceptSource(getDatabase(), SYSTEM, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
    });

    const [row] = await getDatabase()
      .select({ lastSourceCheckedAt: opportunities.lastSourceCheckedAt })
      .from(opportunities)
      .where(eq(opportunities.id, draft.id));

    expect(row?.lastSourceCheckedAt).toBeInstanceOf(Date);
  });
});

describe("data quality reporting", () => {
  it("requires an internal context", async () => {
    const user = actorFor(await makeUser("member@example.com"));
    const error = await captureError(
      buildDataQualityReport(getDatabase(), user, new Date("2026-12-03T00:00:00Z")),
    );
    expect((error as AppError).code).toBe("NOT_FOUND");
  });

  it("flags stale sources, unsourced drafts, unsourced providers and duplicates", async () => {
    const { opportunity } = await makePublishedOpportunity({ slug: "stale-grant" });
    await getDatabase()
      .update(opportunities)
      .set({ lastSourceCheckedAt: new Date("2025-01-01T00:00:00Z") })
      .where(eq(opportunities.id, opportunity.id));

    const draftProvider = await makeProvider({
      slug: "draft-provider",
      officialName: "Draft Provider",
    });
    await makeDraft({ providerId: draftProvider.id, slug: "unsourced-draft" });

    await makeProvider({ slug: "dup-one", officialName: "Duplicate Fund" });
    await makeProvider({ slug: "dup-two", officialName: "DUPLICATE-FUND" });

    const report = await buildDataQualityReport(
      getDatabase(),
      SYSTEM,
      new Date("2026-12-03T00:00:00Z"),
    );

    expect(report.counts.published).toBe(1);
    expect(report.byCode.published_with_stale_source).toBe(1);
    expect(report.byCode.unpublished_without_source).toBeGreaterThanOrEqual(1);
    expect(report.byCode.provider_without_source).toBeGreaterThanOrEqual(1);
    expect(report.byCode.duplicate_provider).toBeGreaterThanOrEqual(1);
  });

  it("flags accepted evidence that disagrees", async () => {
    const { opportunity, reviewerId } = await makePublishedOpportunity({
      slug: "conflicted",
    });

    const second = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      sourceUrl: "https://funder.example.com/second",
      sourceTitle: "Second page",
      sourceType: "programme_announcement",
    });

    const [firstSource] = await getDatabase()
      .select()
      .from(opportunitySources)
      .where(eq(opportunitySources.opportunityId, opportunity.id));

    for (const [sourceId, value] of [
      [firstSource?.id, "31 March 2027"],
      [second.id, "15 April 2027"],
    ] as const) {
      if (!sourceId) continue;
      const claim = await repo.addEvidenceClaim(getDatabase(), SYSTEM, {
        opportunityId: opportunity.id,
        sourceId,
        claim: "deadline",
        valueText: value,
      });
      await getDatabase()
        .update(opportunityEvidence)
        .set({
          status: "accepted",
          reviewerUserId: reviewerId,
          reviewedAt: new Date("2026-12-02T00:00:00Z"),
        })
        .where(eq(opportunityEvidence.id, claim.id));
    }

    const report = await buildDataQualityReport(getDatabase(), SYSTEM);
    expect(report.byCode.conflicting_evidence).toBe(1);
  });
});
