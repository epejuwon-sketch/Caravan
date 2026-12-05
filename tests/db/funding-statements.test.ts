import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase, getSqlClient } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import { fundingProviders, opportunities } from "@/modules/database/schema";
import { opportunityFundingAmounts } from "@/modules/database/schema/funding-amounts";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

const SLUG = "funding-statement-constraint-test";

async function captureError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return null;
  } catch (error) {
    return error;
  }
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  const sql = getSqlClient();
  await sql.unsafe("delete from opportunities where slug = $1", [SLUG]);
  await sql.unsafe("delete from funding_providers where slug = $1", [SLUG]);
});

async function draftOpportunity(): Promise<string> {
  const db = getDatabase();
  const [provider] = await db
    .insert(fundingProviders)
    .values({
      slug: SLUG,
      officialName: "Constraint Test Funder",
      displayName: "Constraint Test Funder",
      providerTypeSlug: "foundation",
      officialWebsiteUrl: "https://example.gov.ng/",
      normalisedName: "constrainttestfunder",
    })
    .returning({ id: fundingProviders.id });

  const [opportunity] = await db
    .insert(opportunities)
    .values({
      slug: SLUG,
      title: "Constraint Test Programme",
      summary: "A programme that exists only to exercise the funding statement rules.",
      description:
        "A programme that exists only to exercise the funding statement rules.",
      providerId: provider!.id,
      opportunityType: "grant",
      financialInstrument: "grant",
    })
    .returning({ id: opportunities.id });

  return opportunity!.id;
}

describe("funding statement integrity", () => {
  it("stores a money statement with its currency and wording", async () => {
    const opportunityId = await draftOpportunity();

    await getDatabase().insert(opportunityFundingAmounts).values({
      opportunityId,
      kind: "per_beneficiary",
      amountMinor: 5_000_000,
      currencyCode: "NGN",
      sourceWording: "Grants of ₦50,000 per beneficiary are available.",
    });

    const rows = await getDatabase().select().from(opportunityFundingAmounts);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.basisPoints).toBeNull();
    expect(rows[0]?.currencyCode).toBe("NGN");
  });

  it("stores a rate statement with basis points and no currency", async () => {
    const opportunityId = await draftOpportunity();

    await getDatabase().insert(opportunityFundingAmounts).values({
      opportunityId,
      kind: "funding_percentage",
      basisPoints: 6000,
      sourceWording: "The grant covers up to 60% of eligible project costs.",
    });

    const rows = await getDatabase().select().from(opportunityFundingAmounts);
    expect(rows[0]?.amountMinor).toBeNull();
    expect(rows[0]?.basisPoints).toBe(6000);
  });

  it("refuses a statement that is both money and a rate", async () => {
    const opportunityId = await draftOpportunity();

    const error = await captureError(
      getDatabase().insert(opportunityFundingAmounts).values({
        opportunityId,
        kind: "funding_percentage",
        amountMinor: 1_000,
        basisPoints: 6000,
        currencyCode: "NGN",
        sourceWording: "Ambiguous sentence.",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("refuses a statement that is neither money nor a rate", async () => {
    const opportunityId = await draftOpportunity();

    const error = await captureError(
      getDatabase().insert(opportunityFundingAmounts).values({
        opportunityId,
        kind: "maximum",
        sourceWording: "No figure at all.",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("refuses a percentage attached to a money kind", async () => {
    const opportunityId = await draftOpportunity();

    const error = await captureError(
      getDatabase().insert(opportunityFundingAmounts).values({
        opportunityId,
        kind: "maximum",
        basisPoints: 5000,
        sourceWording: "Up to 50% of costs.",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("refuses money without a currency", async () => {
    const opportunityId = await draftOpportunity();

    const error = await captureError(
      getDatabase().insert(opportunityFundingAmounts).values({
        opportunityId,
        kind: "fixed",
        amountMinor: 1_000,
        sourceWording: "An amount with no currency.",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("refuses a rate outside one hundred percent", async () => {
    const opportunityId = await draftOpportunity();

    const error = await captureError(
      getDatabase().insert(opportunityFundingAmounts).values({
        opportunityId,
        kind: "funding_percentage",
        basisPoints: 10_001,
        sourceWording: "More than everything.",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("refuses a zero award count", async () => {
    const opportunityId = await draftOpportunity();

    const error = await captureError(
      getDatabase().insert(opportunityFundingAmounts).values({
        opportunityId,
        kind: "fixed",
        amountMinor: 1_000,
        currencyCode: "NGN",
        awardCount: 0,
        sourceWording: "No awards.",
      }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("keeps several figures for one opportunity, each with its own meaning", async () => {
    const opportunityId = await draftOpportunity();
    const db = getDatabase();

    await db.insert(opportunityFundingAmounts).values([
      {
        opportunityId,
        kind: "programme_pool",
        amountMinor: 200_000_000,
        currencyCode: "NGN",
        sourceWording: "A total programme pool of ₦2,000,000 is available.",
        sortOrder: 0,
      },
      {
        opportunityId,
        kind: "per_beneficiary",
        amountMinor: 5_000_000,
        currencyCode: "NGN",
        sourceWording: "Each beneficiary may receive up to ₦50,000.",
        sortOrder: 1,
      },
      {
        opportunityId,
        kind: "match_requirement",
        basisPoints: 2500,
        sourceWording: "A 25% match funding contribution is required.",
        sortOrder: 2,
      },
    ]);

    const rows = await db.select().from(opportunityFundingAmounts);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.kind).sort()).toEqual([
      "match_requirement",
      "per_beneficiary",
      "programme_pool",
    ]);
  });
});
