import { describe, expect, it } from "vitest";

import { percentageStatements } from "@/modules/discovery/extraction/extract";
import { describeFundingStatement } from "@/modules/opportunities/funding-statements";

describe("percentage statements", () => {
  it("reads a funding rate over eligible costs as basis points, not money", () => {
    const statements = percentageStatements(
      "Grants cover up to 60% of eligible project costs for each applicant.",
    );

    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({
      kind: "funding_percentage",
      amountMinor: null,
      basisPoints: 6000,
      currencyCode: null,
    });
  });

  it("reads a stated match requirement as its own kind", () => {
    const statements = percentageStatements(
      "Applicants must provide a 25% match funding contribution towards project costs.",
    );

    expect(statements).toHaveLength(1);
    expect(statements[0]?.kind).toBe("match_requirement");
    expect(statements[0]?.basisPoints).toBe(2500);
  });

  it("keeps a fractional rate exactly", () => {
    const statements = percentageStatements(
      "The programme funds 62.5% of eligible project expenditure.",
    );

    expect(statements[0]?.basisPoints).toBe(6250);
  });

  it("ignores an interest rate, which is not a funding figure", () => {
    expect(
      percentageStatements("The loan carries an interest rate of 9% per annum."),
    ).toEqual([]);
  });

  it("ignores a percentage above one hundred", () => {
    expect(percentageStatements("Costs rose by 140% of project expenditure.")).toEqual(
      [],
    );
  });

  it("ignores a percentage with no funding context", () => {
    expect(percentageStatements("Attendance improved by 12% this year.")).toEqual([]);
  });

  it("does not repeat the same figure stated twice", () => {
    const statements = percentageStatements(
      "Up to 50% of project costs. Remember: up to 50% of project costs is the ceiling.",
    );

    expect(statements).toHaveLength(1);
  });

  it("records the period when the sentence states one", () => {
    const statements = percentageStatements(
      "The grant covers 40% of eligible project costs per year.",
    );

    expect(statements[0]?.period).toBe("per_year");
  });
});

describe("statement descriptions", () => {
  const base = {
    basisPoints: null,
    qualifier: null,
    period: null,
    awardCount: null,
    tierLabel: null,
    sourceWording: "as stated",
  };

  it("prints a money figure with its meaning", () => {
    expect(
      describeFundingStatement({
        ...base,
        kind: "per_beneficiary",
        amountMinor: 5_000_000,
        currencyCode: "NGN",
      }),
    ).toBe("₦50,000.00 per beneficiary");
  });

  it("prints a programme pool as a pool, never as an award", () => {
    expect(
      describeFundingStatement({
        ...base,
        kind: "programme_pool",
        amountMinor: 200_000_000,
        currencyCode: "NGN",
      }),
    ).toBe("₦2,000,000.00 total programme pool");
  });

  it("prints a rate as a percentage", () => {
    expect(
      describeFundingStatement({
        ...base,
        kind: "funding_percentage",
        amountMinor: null,
        basisPoints: 6000,
        currencyCode: null,
      }),
    ).toBe("60% of eligible costs");
  });

  it("keeps a fractional rate readable", () => {
    expect(
      describeFundingStatement({
        ...base,
        kind: "match_requirement",
        amountMinor: null,
        basisPoints: 1250,
        currencyCode: null,
      }),
    ).toBe("12.50% match funding required");
  });

  it("names the tier, the award count and the period when stated", () => {
    expect(
      describeFundingStatement({
        ...base,
        kind: "fixed",
        amountMinor: 1_000_000,
        currencyCode: "GBP",
        tierLabel: "Gold",
        awardCount: 3,
        period: "per_year",
      }),
    ).toBe("Gold: £10,000.00 award (3 awards) per year");
  });

  it("states a maximum project cost without implying an award", () => {
    expect(
      describeFundingStatement({
        ...base,
        kind: "maximum_project_cost",
        amountMinor: 50_000_000,
        currencyCode: "NGN",
      }),
    ).toBe("₦500,000.00 maximum project cost");
  });
});

describe("statement wording", () => {
  const base = {
    amountMinor: 2_000_000_000_00,
    basisPoints: null,
    currencyCode: "NGN",
    qualifier: null,
    period: null,
    awardCount: null,
    tierLabel: null,
    sourceWording: "The total programme budget is NGN 2,000,000,000.",
  };

  it("names a programme budget as a budget, not as an award", () => {
    const text = describeFundingStatement({ ...base, kind: "programme_budget" });
    expect(text).toContain("total programme budget");
    expect(text).not.toContain("award");
  });

  it("names a pool as a pool", () => {
    const text = describeFundingStatement({ ...base, kind: "programme_pool" });
    expect(text).toContain("total programme pool");
  });

  it("prints a rate as a percentage and never as money", () => {
    const text = describeFundingStatement({
      ...base,
      kind: "funding_percentage",
      amountMinor: null,
      basisPoints: 6000,
      currencyCode: null,
      sourceWording: "Up to 60% of eligible costs.",
    });
    expect(text).toContain("60%");
    expect(text).not.toContain("₦");
  });

  it("keeps a project-cost ceiling distinct from an award", () => {
    const text = describeFundingStatement({ ...base, kind: "maximum_project_cost" });
    expect(text).toContain("maximum project cost");
    expect(text).not.toContain("maximum award");
  });
});
