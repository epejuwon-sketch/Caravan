import { describe, expect, it } from "vitest";

import { classifyFundingInstrument } from "@/modules/discovery/classification/instruments";
import {
  extractOpportunity,
  type SourceDocument,
} from "@/modules/discovery/extraction/extract";
import { compareSuggestions } from "@/modules/discovery/intelligence/compare";
import type { AnalysisOutcome } from "@/modules/intelligence/gemini/analyse";

function doc(text: string, overrides: Partial<SourceDocument> = {}): SourceDocument {
  return {
    url: "https://example.org/programme",
    title: "Example programme",
    summary: null,
    text,
    siteName: "Example Foundation",
    publishedAt: null,
    updatedAt: null,
    links: [],
    ...overrides,
  };
}

describe("funding instrument classification", () => {
  it("takes an explicit label over every keyword", () => {
    const result = classifyFundingInstrument(
      "Funding type: Grant. This competition awards a grant of £50,000 to the winner.",
    );
    expect(result.instrument).toBe("grant");
    expect(result.basis).toBe("labelled");
    expect(result.confidence).toBeGreaterThanOrEqual(0.95);
  });

  it("never turns a repayable facility into a grant", () => {
    const result = classifyFundingInstrument(
      "The LSETF Loan Programme offers loans at 9% interest rate per annum to registered residents.",
    );
    expect(result.instrument).toBe("loan");
    expect(result.components.map((component) => component.instrument)).not.toContain(
      "grant",
    );
  });

  it("returns unknown when no instrument is stated", () => {
    const result = classifyFundingInstrument(
      "A programme for small businesses in Lagos State that supports growth.",
    );
    expect(result.instrument).toBe("unknown");
    expect(result.basis).toBe("none");
    expect(result.confidence).toBe(0);
  });

  it.each([
    ["loan guarantee facility for women-owned businesses", "guarantee"],
    ["The state offers a fertiliser subsidy to registered farmers.", "subsidy"],
    [
      "Investors receive a convertible note that matures in 2027.",
      "convertible_financing",
    ],
    ["Invitation to bid: supply of medical equipment.", "procurement_contract"],
    ["A research grant for early-career scientists.", "research_funding"],
    ["The fellowship covers tuition and a stipend.", "fellowship"],
    ["The scholarship covers tuition fees.", "scholarship"],
    ["Equity investment of up to 20% in the company.", "equity_investment"],
    ["A senior loan of US$50 million to the bank.", "debt_financing"],
  ])("classifies %s as %s", (text, expected) => {
    expect(classifyFundingInstrument(text).instrument).toBe(expected);
  });

  it("records several components when a programme genuinely offers them", () => {
    const result = classifyFundingInstrument(
      "The programme combines a €100 million non-sovereign credit facility with a €2.5 million technical-assistance grant.",
    );
    const instruments = result.components.map((component) => component.instrument);
    expect(instruments).toEqual(
      expect.arrayContaining(["loan", "technical_assistance", "grant"]),
    );
    expect(result.ambiguous).toBe(false);
  });

  it("flags a page that offers one instrument or another with no structure", () => {
    const result = classifyFundingInstrument(
      "Applicants may receive a grant or loan depending on the assessment.",
    );
    expect(result.ambiguous).toBe(true);
    expect(result.confidence).toBeLessThan(0.8);
  });

  it("keeps the publisher wording as evidence", () => {
    const result = classifyFundingInstrument(
      "Loans are offered at 9% interest rate per annum to registered businesses.",
    );
    expect(result.evidence).toContain("interest rate");
  });

  it("clamps evidence to the length the stored extraction allows", () => {
    // A live LSETF sentence ran past 400 characters and failed the run when the
    // candidate was validated.
    const longSentence = `The facility provides ${"very ".repeat(120)}repayable loans.`;
    const result = classifyFundingInstrument(longSentence);
    for (const component of result.components) {
      expect(component.evidence.length).toBeLessThanOrEqual(400);
    }
    expect(result.evidence?.length ?? 0).toBeLessThanOrEqual(400);
  });
});

describe("funding amounts and currencies", () => {
  it("keeps a stated currency and amount", () => {
    const extraction = extractOpportunity(
      doc("The grant provides EUR 50,000 to each selected organisation."),
    );
    expect(extraction.funding.kind.value).toBe("fixed");
    expect(extraction.funding.currencyCode.value).toBe("EUR");
    expect(extraction.funding.fixedMinor.value).toBe(5_000_000);
  });

  it("does not invent a currency for a figure with no symbol", () => {
    const extraction = extractOpportunity(
      doc("Up to 500,000 is available for the selected business."),
    );
    expect(extraction.funding.fixedMinor.status).toBe("not_stated");
    expect(extraction.funding.currencyCode.status).toBe("not_stated");
  });

  it("does not treat a percentage as an award", () => {
    const extraction = extractOpportunity(
      doc("Loans attract 9% interest rate per annum and an equity contribution of 5%."),
    );
    expect(extraction.funding.statements).toEqual([]);
    expect(extraction.funding.kind.status).toBe("not_stated");
  });

  it("reports several figures as ambiguous rather than choosing one", () => {
    const extraction = extractOpportunity(
      doc("Grants of NGN 50,000, NGN 500,000 and NGN 250,000 are available."),
    );
    expect(extraction.funding.kind.status).toBe("ambiguous");
    expect(extraction.warnings).toContain("award_amount_ambiguous");
  });
});

describe("date extraction", () => {
  it("reads a labelled closing date", () => {
    const extraction = extractOpportunity(
      doc("Applications close on 30 June 2027. The programme supports clinics."),
    );
    expect(extraction.deadline.value).toBe("2027-06-30");
  });

  it("does not use a publication date as an opening date", () => {
    const extraction = extractOpportunity(
      doc("Stakeholders met in Lagos on 17 November 2026 to discuss the report.", {
        publishedAt: "2026-11-17T09:00:00+01:00",
      }),
    );
    expect(extraction.opensAt.status).toBe("not_stated");
    expect(extraction.sourcePublishedAt.value).toBe("2026-11-17");
  });

  it("refuses a date the page marks as a past cycle", () => {
    const text = "Applications close on 30 June 2019 for the 2019 cycle.";
    const extraction = extractOpportunity(doc(text), { historicalCycle: true });
    expect(extraction.deadline.status).toBe("ambiguous");
    expect(extraction.warnings).toContain("deadline_historical_cycle");
  });

  it("keeps a current cycle date when the page does not mark it as past", () => {
    const extraction = extractOpportunity(
      doc("Applications close on 30 June 2027 for the 2027 cycle."),
    );
    expect(extraction.deadline.value).toBe("2027-06-30");
  });
});

describe("unknown eligibility", () => {
  it("records eligibility as unstated instead of guessing", () => {
    const extraction = extractOpportunity(doc("A programme that supports growth."));
    expect(extraction.countries.status).toBe("not_stated");
    expect(extraction.applicantTypes.status).toBe("not_stated");
    expect(extraction.warnings).toContain("eligibility_not_stated");
  });
});

describe("AI suggestion comparison", () => {
  const outcome: AnalysisOutcome = {
    isOpportunity: true,
    claims: [
      {
        field: "title",
        value: "Community Health Grant",
        evidenceQuote: "Community Health Grant",
        basis: "explicit",
        confidenceBasisPoints: null,
        evidenceVerified: true,
      },
      {
        field: "closingDate",
        value: "2028-01-01",
        evidenceQuote: "1 January 2028",
        basis: "explicit",
        confidenceBasisPoints: null,
        evidenceVerified: true,
      },
    ],
    dropped: [{ field: "amountText", reason: "quote_not_in_source" }],
    duplicates: [],
    missingInformation: [],
    contradictions: [],
  };

  it("agrees where the two readings match", () => {
    const extraction = extractOpportunity(
      doc("The Community Health Grant closes on 30 June 2027.", {
        title: "Community Health Grant",
      }),
    );
    const comparison = compareSuggestions(outcome, extraction);
    expect(comparison.agreements.map((entry) => entry.field)).toContain("title");
  });

  it("reports a contradiction rather than accepting the suggestion", () => {
    const extraction = extractOpportunity(
      doc("The Community Health Grant closes on 30 June 2027."),
    );
    const comparison = compareSuggestions(outcome, extraction);
    expect(comparison.conflicts.map((entry) => entry.field)).toContain("closingDate");
    expect(comparison.consistent).toBe(false);
  });

  it("records dropped and unsupported suggestions", () => {
    const extraction = extractOpportunity(doc("The Community Health Grant is open."));
    const comparison = compareSuggestions(outcome, extraction);
    expect(comparison.unsupported).toEqual(
      expect.arrayContaining([
        { field: "amountText", reason: "quote_not_in_source" },
        { field: "closingDate", reason: "no_deterministic_value" },
      ]),
    );
  });
});
