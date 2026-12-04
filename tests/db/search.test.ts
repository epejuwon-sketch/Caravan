import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { opportunitySearchSchema } from "@/modules/search/schema";
import { getCatalogue } from "@/modules/opportunities/service";
import { searchOpportunities } from "@/modules/search/service";

import {
  makeDraft,
  makeProvider,
  makePublishedOpportunity,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

function query(overrides: Record<string, unknown> = {}) {
  return opportunitySearchSchema.parse(overrides);
}

async function seedCatalogue() {
  const first = await makePublishedOpportunity({
    slug: "agri-youth-grant",
    title: "Youth Agriculture Grant",
    summary: "Grant for young farmers in Nigeria.",
    description: "A grant supporting young agricultural entrepreneurs.",
    provider: { slug: "agri-funder", officialName: "Agri Funder" },
    reviewerEmail: "r1@example.com",
    closesAt: new Date("2027-03-31T23:59:59Z"),
  });
  const second = await makePublishedOpportunity({
    slug: "health-sme-loan",
    title: "SME Health Equipment Loan",
    summary: "Repayable finance for clinics.",
    description: "A loan facility for private clinics.",
    opportunityType: "loan",
    financialInstrument: "loan",
    provider: { slug: "health-funder", officialName: "Health Funder" },
    reviewerEmail: "r2@example.com",
    closesAt: new Date("2027-01-15T23:59:59Z"),
  });
  return { first, second };
}

describe("opportunity search", () => {
  it("returns only published records", async () => {
    await seedCatalogue();
    const draftProvider = await makeProvider({
      slug: "draft-funder",
      officialName: "Draft Funder",
    });
    await makeDraft({
      providerId: draftProvider.id,
      slug: "draft-only",
      title: "Draft only",
    });

    const result = await searchOpportunities(getDatabase(), query());
    expect(result.total).toBe(2);
    expect(result.items.map((item) => item.slug).sort()).toEqual([
      "agri-youth-grant",
      "health-sme-loan",
    ]);
  });

  it("ranks an exact title match first and explains why", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(
      getDatabase(),
      query({ q: "Youth Agriculture Grant" }),
    );
    expect(result.items[0]?.slug).toBe("agri-youth-grant");
    expect(result.items[0]?.relevance.titleExact).toBe(true);
    expect(result.items[0]?.relevance.explanation).toMatch(/exactly/);
  });

  it("matches on funder name", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(
      getDatabase(),
      query({ q: "Health Funder" }),
    );
    expect(result.items[0]?.slug).toBe("health-sme-loan");
    expect(result.items[0]?.relevance.providerMatch).toBe(true);
  });

  it("filters by financial instrument", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(
      getDatabase(),
      query({ instrument: "loan" }),
    );
    expect(result.items.map((item) => item.slug)).toEqual(["health-sme-loan"]);
    expect(result.facets.instruments).toEqual([{ value: "loan", count: 1 }]);
  });

  it("filters by category", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(getDatabase(), query({ category: "loan" }));
    expect(result.total).toBe(1);
    expect(result.facets.categories[0]?.value).toBe("loan");
  });

  it("filters by country", async () => {
    await seedCatalogue();
    const nigerian = await searchOpportunities(getDatabase(), query({ country: "NG" }));
    const british = await searchOpportunities(getDatabase(), query({ country: "GB" }));
    expect(nigerian.total).toBe(2);
    expect(british.total).toBe(0);
  });

  it("filters by applicant type", async () => {
    await seedCatalogue();
    const startups = await searchOpportunities(
      getDatabase(),
      query({ applicantType: "startups" }),
    );
    const ngos = await searchOpportunities(
      getDatabase(),
      query({ applicantType: "ngos" }),
    );
    expect(startups.total).toBe(2);
    expect(ngos.total).toBe(0);
  });

  it("filters by closing date", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(
      getDatabase(),
      query({ closingAfter: new Date("2027-02-01T00:00:00Z") }),
    );
    expect(result.items.map((item) => item.slug)).toEqual(["agri-youth-grant"]);
  });

  it("sorts by closing date", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(
      getDatabase(),
      query({ sort: "closing_soon" }),
    );
    expect(result.items.map((item) => item.slug)).toEqual([
      "health-sme-loan",
      "agri-youth-grant",
    ]);
  });

  it("paginates with explicit metadata", async () => {
    await seedCatalogue();
    const firstPage = await searchOpportunities(
      getDatabase(),
      query({ page: 1, pageSize: 1 }),
    );
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.total).toBe(2);
    expect(firstPage.pageCount).toBe(2);
    expect(firstPage.hasNext).toBe(true);
    expect(firstPage.hasPrevious).toBe(false);

    const secondPage = await searchOpportunities(
      getDatabase(),
      query({ page: 2, pageSize: 1 }),
    );
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.hasNext).toBe(false);
    expect(secondPage.hasPrevious).toBe(true);
    expect(secondPage.items[0]?.slug).not.toBe(firstPage.items[0]?.slug);
  });

  it("returns an empty page past the end without error", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(getDatabase(), query({ page: 9 }));
    expect(result.items).toEqual([]);
    expect(result.total).toBe(2);
    expect(result.pageCount).toBe(1);
  });

  it("treats a SQL metacharacter query as text and keeps the table intact", async () => {
    await seedCatalogue();
    const attack = "'; drop table opportunities; --";
    const result = await searchOpportunities(getDatabase(), query({ q: attack }));
    expect(result.total).toBe(0);

    const after = await searchOpportunities(getDatabase(), query());
    expect(after.total).toBe(2);
  });

  it("treats LIKE wildcards in the query as literal characters", async () => {
    await seedCatalogue();
    const result = await searchOpportunities(getDatabase(), query({ q: "%" }));
    expect(result.total).toBe(0);
  });

  it("filters the public catalogue by financial instrument", async () => {
    await seedCatalogue();
    const page = await getCatalogue(getDatabase(), { financialInstrument: "loan" });
    expect(page.result.items.map((item) => item.slug)).toEqual(["health-sme-loan"]);
    expect(page.result.total).toBe(1);
  });

  it("filters by amount range", async () => {
    await makePublishedOpportunity({
      slug: "big-grant",
      title: "Large infrastructure grant",
      provider: { slug: "big-funder", officialName: "Big Funder" },
      reviewerEmail: "r3@example.com",
      fundingMinMinor: 50_000_000,
      fundingMaxMinor: 200_000_000,
      currencyCode: "NGN",
    });

    const matching = await searchOpportunities(
      getDatabase(),
      query({ minAmount: 60_000_000, maxAmount: 70_000_000 }),
    );
    const tooSmall = await searchOpportunities(
      getDatabase(),
      query({ maxAmount: 1_000 }),
    );
    expect(matching.total).toBe(1);
    expect(tooSmall.total).toBe(0);
  });
});
