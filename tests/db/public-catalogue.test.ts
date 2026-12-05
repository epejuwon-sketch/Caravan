import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/modules/database/client";
import {
  opportunityEvidence,
  opportunityFundingAmounts,
  opportunitySources,
} from "@/modules/database/schema";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { getCatalogue, getPublicOpportunity } from "@/modules/opportunities/service";

import {
  makeDraft,
  makeProvider,
  makePublishedOpportunity,
  makeReviewer,
  makeUser,
  publishOpportunity,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("public catalogue", () => {
  it("lists only published records", async () => {
    await makePublishedOpportunity({
      slug: "published-grant",
      title: "Published grant",
    });
    const draftProvider = await makeProvider({
      slug: "draft-funder",
      officialName: "Draft Funder",
    });
    await makeDraft({
      providerId: draftProvider.id,
      slug: "draft-grant",
      title: "Draft grant",
    });

    const result = await repo.searchPublishedOpportunities(getDatabase());
    expect(result.total).toBe(1);
    expect(result.items.map((row) => row.slug)).toEqual(["published-grant"]);
  });

  it("hides a draft from slug lookup and from the public detail read", async () => {
    const provider = await makeProvider();
    await makeDraft({ providerId: provider.id, slug: "hidden-draft" });

    expect(await repo.findPublishedOpportunityBySlug(getDatabase(), "hidden-draft")).toBe(
      undefined,
    );
    expect(await getPublicOpportunity(getDatabase(), "hidden-draft")).toBeUndefined();
  });

  it("filters by category, country and beneficiary type", async () => {
    await makePublishedOpportunity({
      slug: "ng-fellowship",
      provider: { slug: "fellowship-funder", officialName: "Fellowship Funder" },
      categorySlugs: ["fellowships"],
      countryCodes: ["NG"],
      beneficiaryTypeSlugs: ["researchers"],
    });
    await makePublishedOpportunity({
      slug: "uk-grant",
      provider: { slug: "uk-funder", officialName: "UK Funder" },
      categorySlugs: ["grants"],
      countryCodes: ["GB"],
      beneficiaryTypeSlugs: ["ngos"],
      reviewerEmail: "uk-reviewer@example.com",
    });

    expect(
      (
        await repo.searchPublishedOpportunities(getDatabase(), {
          categorySlug: "fellowships",
        })
      ).items.map((row) => row.slug),
    ).toEqual(["ng-fellowship"]);

    expect(
      (
        await repo.searchPublishedOpportunities(getDatabase(), {
          countryCode: "GB",
        })
      ).items.map((row) => row.slug),
    ).toEqual(["uk-grant"]);

    expect(
      (
        await repo.searchPublishedOpportunities(getDatabase(), {
          beneficiaryTypeSlug: "researchers",
        })
      ).items.map((row) => row.slug),
    ).toEqual(["ng-fellowship"]);
  });

  it("matches free text against the title and the funder name", async () => {
    await makePublishedOpportunity({
      slug: "climate-innovation",
      title: "Climate innovation challenge",
      provider: { slug: "green-funder", officialName: "Green Future Trust" },
    });
    await makePublishedOpportunity({
      slug: "health-grant",
      title: "Community health grant",
      provider: { slug: "health-funder", officialName: "Health Foundation" },
      reviewerEmail: "second@example.com",
    });

    const byTitle = await repo.searchPublishedOpportunities(getDatabase(), {
      query: "climate",
    });
    expect(byTitle.items.map((row) => row.slug)).toEqual(["climate-innovation"]);

    const byFunder = await repo.searchPublishedOpportunities(getDatabase(), {
      query: "health foundation",
    });
    expect(byFunder.items.map((row) => row.slug)).toEqual(["health-grant"]);
  });

  it("treats LIKE wildcards in the search box as literal characters", async () => {
    await makePublishedOpportunity({ slug: "percent-grant", title: "100% funded grant" });
    await makePublishedOpportunity({
      slug: "other-grant",
      title: "Other grant",
      provider: { slug: "other-funder", officialName: "Other Funder" },
      reviewerEmail: "other@example.com",
    });

    const result = await repo.searchPublishedOpportunities(getDatabase(), {
      query: "%",
    });
    expect(result.items.map((row) => row.slug)).toEqual(["percent-grant"]);
  });

  it("paginates and reports the total independently of the page size", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("pager@example.com");

    for (const suffix of ["one", "two", "three"]) {
      const draft = await makeDraft({
        providerId: provider.id,
        slug: `paged-${suffix}`,
        title: `Paged ${suffix}`,
      });
      await publishOpportunity(
        draft.id,
        reviewerId,
        `https://funder.example.com/${suffix}`,
      );
    }

    const first = await getCatalogue(getDatabase(), { page: 1 });
    expect(first.result.total).toBe(3);
    expect(first.pageCount).toBe(1);
    expect(first.result.items).toHaveLength(3);

    const smallPage = await repo.searchPublishedOpportunities(getDatabase(), {
      limit: 2,
      offset: 0,
    });
    expect(smallPage.items).toHaveLength(2);
    expect(smallPage.total).toBe(3);
  });

  it("excludes listings whose deadline has already passed", async () => {
    await makePublishedOpportunity({ slug: "future-grant" });
    const { opportunity, reviewerId } = await makePublishedOpportunity({
      slug: "past-grant",
      provider: { slug: "past-funder", officialName: "Past Funder" },
      closesAt: new Date("2020-01-01T00:00:00Z"),
      reviewerEmail: "past@example.com",
    });
    expect(opportunity.status).toBe("published");
    expect(reviewerId).toBeTruthy();

    const result = await repo.searchPublishedOpportunities(getDatabase(), {
      closingAfter: new Date("2026-01-01T00:00:00Z"),
    });
    expect(result.items.map((row) => row.slug)).toEqual(["future-grant"]);
  });

  it("returns the full public detail for a published record", async () => {
    await makePublishedOpportunity({
      slug: "detail-grant",
      title: "Detail grant",
      categorySlugs: ["grants"],
      countryCodes: ["NG"],
      beneficiaryTypeSlugs: ["startups"],
      requiredDocumentSlugs: ["registration-certificate", "bank-statement"],
      provider: { slug: "detail-funder", officialName: "Detail Funder" },
    });

    const detail = await getPublicOpportunity(getDatabase(), "detail-grant");
    expect(detail).toBeDefined();
    expect(detail?.provider.name).toBe("Detail Funder");
    expect(detail?.provider.websiteUrl).toBe("https://funder.example.com");
    expect(detail?.categorySlugs).toEqual(["grants"]);
    expect(detail?.countryCodes).toEqual(["NG"]);
    expect(detail?.beneficiaryTypeSlugs).toEqual(["startups"]);
    expect(detail?.requiredDocumentSlugs.sort()).toEqual([
      "bank-statement",
      "registration-certificate",
    ]);
    expect(detail?.sources).toHaveLength(1);
  });
});

describe("public funding statements", () => {
  async function addEvidence(
    opportunityId: string,
    status: "pending" | "accepted" | "rejected",
    reviewerId: string,
  ): Promise<string> {
    const db = getDatabase();
    const [source] = await db
      .insert(opportunitySources)
      .values({
        opportunityId,
        sourceUrl: `https://funder.example.com/${status}-${Math.random().toString(36).slice(2)}`,
        sourceTitle: "Official programme page",
        sourceType: "provider_page",
        status: "accepted",
        retrievedAt: new Date(),
        lastCheckedAt: new Date(),
        reviewerUserId: reviewerId,
        reviewedAt: new Date(),
      })
      .returning({ id: opportunitySources.id });

    const [evidence] = await db
      .insert(opportunityEvidence)
      .values({
        opportunityId,
        sourceId: source!.id,
        claim: "award_amount",
        valueText: "A figure the page states.",
        excerpt: "A figure the page states.",
        status,
        ...(status === "accepted"
          ? { reviewerUserId: reviewerId, reviewedAt: new Date() }
          : {}),
      })
      .returning({ id: opportunityEvidence.id });
    return evidence!.id;
  }

  it("shows only accepted statements, and never a pending or rejected one", async () => {
    const { opportunity, reviewerId } = await makePublishedOpportunity({
      slug: "statement-visibility",
      title: "Statement visibility grant",
      provider: { slug: "visibility-funder", officialName: "Visibility Funder" },
    });
    const db = getDatabase();

    const acceptedId = await addEvidence(opportunity.id, "accepted", reviewerId);
    const pendingId = await addEvidence(opportunity.id, "pending", reviewerId);
    const rejectedId = await addEvidence(opportunity.id, "rejected", reviewerId);

    await db.insert(opportunityFundingAmounts).values([
      {
        opportunityId: opportunity.id,
        kind: "programme_pool",
        amountMinor: 250_000_000,
        currencyCode: "NGN",
        sourceWording: "A total programme pool of ₦2,500,000 is available.",
        evidenceId: acceptedId,
        sortOrder: 0,
      },
      {
        opportunityId: opportunity.id,
        kind: "maximum",
        amountMinor: 5_000_000,
        currencyCode: "NGN",
        sourceWording: "Awards of up to ₦50,000 are offered.",
        evidenceId: pendingId,
        sortOrder: 1,
      },
      {
        opportunityId: opportunity.id,
        kind: "fixed",
        amountMinor: 900_000_000,
        currencyCode: "NGN",
        sourceWording: "Each winner receives ₦9,000,000.",
        evidenceId: rejectedId,
        sortOrder: 2,
      },
      {
        opportunityId: opportunity.id,
        kind: "minimum",
        amountMinor: 1_000_000,
        currencyCode: "NGN",
        sourceWording: "The smallest award is ₦10,000.",
        sortOrder: 3,
      },
    ]);

    const detail = await getPublicOpportunity(getDatabase(), "statement-visibility");
    expect(detail?.fundingStatements.map((row) => row.kind).sort()).toEqual([
      "minimum",
      "programme_pool",
    ]);
    expect(detail?.fundingStatements.some((row) => row.amountMinor === 900_000_000)).toBe(
      false,
    );
    expect(detail?.fundingStatements.some((row) => row.amountMinor === 5_000_000)).toBe(
      false,
    );
  });
});
