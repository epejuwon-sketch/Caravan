import { describe, expect, it } from "vitest";

import { assessDuplicate } from "@/modules/discovery/deduplication/match";
import { similarityBasisPoints } from "@/modules/discovery/deduplication/similarity";
import {
  extractDeadline,
  extractOpeningDate,
  parseDate,
} from "@/modules/discovery/normalisation/date";
import { slugWithSuffix } from "@/modules/discovery/normalisation/text";
import { extractMoney } from "@/modules/discovery/normalisation/money";
import { canonicaliseUrl, resolveUrl } from "@/modules/discovery/normalisation/url";
import {
  classifyApplicantTypes,
  classifyCountries,
  classifyLabelledFundingType,
  classifyOpportunityType,
} from "@/modules/discovery/normalisation/vocabulary";
import { normaliseTitle, slugify } from "@/modules/discovery/normalisation/text";

describe("naira amount extraction", () => {
  it("reads the N prefix used on Nigerian programme pages", () => {
    const result = extractMoney("LSETF Micro Enterprise Loan (N50,000 - N500,000)");
    expect(result.amounts.map((amount) => amount.minorUnits)).toEqual([
      5_000_000, 50_000_000,
    ]);
    expect(result.amounts.every((amount) => amount.currencyCode === "NGN")).toBe(true);
    expect(result.range).toEqual({
      minMinor: 5_000_000,
      maxMinor: 50_000_000,
      currencyCode: "NGN",
    });
  });

  it("reads the =N= notation", () => {
    const result = extractMoney("MAXIMUM LOAN AMOUNT =N=500,000");
    expect(result.amounts[0]).toMatchObject({
      currencyCode: "NGN",
      minorUnits: 50_000_000,
      kind: "max",
    });
  });

  it("reads a scaled naira amount", () => {
    const result = extractMoney("MAXIMUM LOAN SIZE =N=5M");
    expect(result.amounts[0]).toMatchObject({
      currencyCode: "NGN",
      minorUnits: 500_000_000,
    });
  });

  it("does not read a bare letter N followed by a small number", () => {
    expect(extractMoney("The N1 highway runs north.").amounts).toEqual([]);
    expect(extractMoney("IN2015 the fund was created.").amounts).toEqual([]);
  });

  it("keeps a multi-amount page ambiguous rather than guessing", () => {
    const result = extractMoney(
      "Micro loan N50,000 to N500,000. SME loan N500,000 to N5,000,000.",
    );
    expect(result.ambiguous).toBe(true);
  });
});

describe("money extraction", () => {
  it("parses a naira amount with thousands separators into minor units", () => {
    const result = extractMoney("Award: ₦5,000,000 for the winner.");
    expect(result.amounts[0]).toMatchObject({
      currencyCode: "NGN",
      minorUnits: 500_000_000,
      kind: "fixed",
    });
    expect(result.ambiguous).toBe(false);
  });

  it("parses a scale word without floating point error", () => {
    const result = extractMoney("Grant of NGN 2.5 million");
    expect(result.amounts[0]?.minorUnits).toBe(250_000_000);
  });

  it("reads 'up to' as a maximum", () => {
    const result = extractMoney("Awards of up to $10,000 are available.");
    expect(result.amounts[0]).toMatchObject({ kind: "max", minorUnits: 1_000_000 });
  });

  it("reads 'between' as a range", () => {
    const result = extractMoney("Grants between £5,000 and £10,000");
    expect(result.range).toEqual({
      minMinor: 500_000,
      maxMinor: 1_000_000,
      currencyCode: "GBP",
    });
  });

  it("flags mixed currencies as ambiguous", () => {
    const result = extractMoney("Up to ₦5,000,000 or $10,000");
    expect(result.ambiguous).toBe(true);
  });

  it("ignores bare numbers with no currency", () => {
    expect(extractMoney("The 2026 programme has 500 places.").amounts).toEqual([]);
  });
});

describe("date parsing", () => {
  it("parses an ISO date", () => {
    expect(parseDate("2026-03-31")).toMatchObject({ iso: "2026-03-31", status: "found" });
  });

  it("parses a written day-month-year date", () => {
    expect(parseDate("31 March 2026")).toMatchObject({
      iso: "2026-03-31",
      status: "found",
    });
  });

  it("refuses a slash date that could be either order", () => {
    expect(parseDate("03/04/2026")).toMatchObject({ status: "ambiguous", iso: null });
  });

  it("resolves an unambiguous month-first slash date", () => {
    expect(parseDate("03/31/2026")).toMatchObject({ iso: "2026-03-31", status: "found" });
  });

  it("rejects a date that does not exist", () => {
    expect(parseDate("2026-02-31")).toMatchObject({ status: "invalid", iso: null });
  });

  it("refuses a month with no day", () => {
    expect(parseDate("March 2026")).toMatchObject({ status: "ambiguous", iso: null });
  });

  it("only extracts a deadline when the source labels one", () => {
    expect(extractDeadline("Applications close on 15 May 2026.")).toMatchObject({
      iso: "2026-05-15",
      status: "found",
    });
    expect(extractDeadline("Founded in 2019, the fund has grown.").status).toBe(
      "not_found",
    );
  });

  it("records a stated timezone", () => {
    expect(parseDate("2026-03-31 17:00 UTC").timezoneHint).toBe("UTC");
  });
});

describe("URL canonicalisation", () => {
  it("drops tracking parameters, fragments and trailing slashes", () => {
    expect(
      canonicaliseUrl("https://Example.org/grants/apply/?utm_source=x&b=2&a=1#top"),
    ).toBe("https://example.org/grants/apply?a=1&b=2");
  });

  it("resolves relative links", () => {
    expect(resolveUrl("https://example.org/grants/", "/apply")).toBe(
      "https://example.org/apply",
    );
  });

  it("refuses non-http schemes", () => {
    expect(canonicaliseUrl("mailto:grants@example.org")).toBeNull();
  });
});

describe("vocabulary mapping", () => {
  it("classifies a Nigerian startup grant", () => {
    const text = "Startup grant for Nigerian SMEs and entrepreneurs.";
    expect(classifyOpportunityType(text)).toBe("grant");
    expect(classifyApplicantTypes(text)).toContain("startups");
    expect(classifyCountries(text)).toEqual({ codes: ["NG"], global: false });
  });

  it("reads an explicitly labelled funding type", () => {
    expect(classifyLabelledFundingType("Funding type Grant Project size ...")).toBe(
      "grant",
    );
    expect(classifyLabelledFundingType("Funding type: Loan")).toBe("loan");
    expect(classifyLabelledFundingType("No label here")).toBeNull();
  });

  it("classifies an international fellowship", () => {
    const text = "A fellowship open to researchers worldwide.";
    expect(classifyOpportunityType(text)).toBe("fellowship");
    expect(classifyCountries(text).global).toBe(true);
  });
});

describe("labelled dates", () => {
  it("does not let an opening label take the closing date", () => {
    const text =
      "Opening date : 1 December 2015, 12:01am (Midnight) Closing date : 31 March 2030, 11:59pm (Midnight)";
    expect(extractOpeningDate(text)).toMatchObject({ iso: "2015-12-01" });
    expect(extractDeadline(text)).toMatchObject({ iso: "2030-03-31" });
  });

  it("ignores an incidental cue with no date beside it", () => {
    const text = "This link opens in a new tab. Applications close on 31 March 2027.";
    expect(extractDeadline(text)).toMatchObject({ iso: "2027-03-31" });
    expect(extractOpeningDate(text).status).toBe("not_found");
  });
});

describe("duplicate assessment", () => {
  const existing = [
    {
      id: "00000000-0000-0000-0000-000000000001",
      canonicalUrls: ["https://funder.example.org/grant-a"],
      title: "Women in Tech Grant",
      providerName: "Example Foundation",
      applicationUrl: "https://funder.example.org/apply",
    },
  ];

  it("matches the same canonical URL exactly", () => {
    const result = assessDuplicate(
      {
        canonicalUrl: "https://funder.example.org/grant-a",
        title: null,
        providerName: null,
        applicationUrl: null,
      },
      existing,
    );
    expect(result).toMatchObject({ outcome: "exact_duplicate", method: "canonical_url" });
  });

  it("treats two calls on one page as related, not as the same record", () => {
    const sectioned = [
      {
        id: "00000000-0000-0000-0000-0000000000ee",
        canonicalUrls: ["https://www.boi.ng/sustainability/adaptation-fund"],
        sectionKeys: ["executing-entity-1-ee1-programme-management"],
        title: "Adaptation Fund — Executing Entity 1 (EE1)",
        providerName: "Bank of Industry",
        applicationUrl: null,
      },
    ];
    const result = assessDuplicate(
      {
        canonicalUrl: "https://www.boi.ng/sustainability/adaptation-fund",
        sectionKey: "executing-entity-2-ee2-independent-verification",
        title: "Adaptation Fund — Executing Entity 2 (EE2)",
        providerName: "Bank of Industry",
        applicationUrl: null,
      },
      sectioned,
    );
    // Same page, different call: the reviewer sees the link, and the second
    // call is still allowed to become its own draft.
    expect(result.outcome).toBe("related");
    expect(result.evidence).toMatchObject({
      relatedBy: "same_page_different_call",
    });
  });

  it("still matches the same call on a sectioned page exactly", () => {
    const sectioned = [
      {
        id: "00000000-0000-0000-0000-0000000000ee",
        canonicalUrls: ["https://www.boi.ng/sustainability/adaptation-fund"],
        sectionKeys: ["executing-entity-1-ee1-programme-management"],
        title: "Adaptation Fund — Executing Entity 1 (EE1)",
        providerName: "Bank of Industry",
        applicationUrl: null,
      },
    ];
    const result = assessDuplicate(
      {
        canonicalUrl: "https://www.boi.ng/sustainability/adaptation-fund",
        sectionKey: "executing-entity-1-ee1-programme-management",
        title: "Adaptation Fund — Executing Entity 1 (EE1)",
        providerName: "Bank of Industry",
        applicationUrl: null,
      },
      sectioned,
    );
    expect(result).toMatchObject({ outcome: "exact_duplicate", method: "canonical_url" });
  });

  it("matches the same provider and title exactly", () => {
    const result = assessDuplicate(
      {
        canonicalUrl: "https://other.example.org/grant",
        title: "Women in Tech Grant",
        providerName: "Example Foundation",
        applicationUrl: null,
      },
      existing,
    );
    expect(result).toMatchObject({
      outcome: "exact_duplicate",
      method: "provider_and_title",
    });
  });

  it("reports a near-identical title as a duplicate candidate", () => {
    const result = assessDuplicate(
      {
        canonicalUrl: "https://other.example.org/grant",
        title: "Women in Tech Grant 2026",
        providerName: "Example Foundation",
        applicationUrl: null,
      },
      existing,
    );
    expect(["possible_duplicate", "strong_duplicate"]).toContain(result.outcome);
    expect(result.matchedOpportunityId).toBe(existing[0]!.id);
  });

  it("keeps a weaker same-provider match as related, not a duplicate", () => {
    const result = assessDuplicate(
      {
        canonicalUrl: "https://other.example.org/grant",
        title: "Women in Technology Grant Scheme",
        providerName: "Example Foundation",
        applicationUrl: null,
      },
      existing,
    );
    expect(result.outcome).toBe("related");
    expect(result.matchedOpportunityId).toBe(existing[0]!.id);
  });

  it("does not match an unrelated programme", () => {
    const result = assessDuplicate(
      {
        canonicalUrl: "https://other.example.org/health",
        title: "Rural Health Equipment Fund",
        providerName: "Another Trust",
        applicationUrl: null,
      },
      existing,
    );
    expect(result.outcome).toBe("no_match");
  });

  it("scores identical titles at 1000 basis points", () => {
    expect(similarityBasisPoints("Women in Tech Grant", "Women in Tech Grant")).toBe(
      1000,
    );
    expect(
      similarityBasisPoints("Women in Tech Grant", "Rural Health Fund"),
    ).toBeLessThan(400);
  });
});

describe("text helpers", () => {
  it("normalises punctuation and case for comparison", () => {
    expect(normaliseTitle("Women's Tech & Innovation Grant!")).toBe(
      "women s tech and innovation grant",
    );
  });

  it("builds a slug", () => {
    expect(slugify("Women's Tech & Innovation Grant")).toBe(
      "womens-tech-innovation-grant",
    );
  });
});

describe("slugWithSuffix", () => {
  it("never leaves a double hyphen when the base is truncated", () => {
    const slug = slugWithSuffix(
      "GOV-UK Find a grant Community and Environment Fund (CEF) and Business and Local Economy Fund (BLEF) - GOV-UK Find a grant",
      "9ebe784d",
    );
    expect(slug.endsWith("-9ebe784d")).toBe(true);
    expect(slug).not.toContain("--");
    expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it("falls back to a usable base when the input has no letters", () => {
    expect(slugWithSuffix("—", "abcd1234")).toBe("entry-abcd1234");
  });
});

describe("labelled dates", () => {
  const page =
    "Opening date : 8 March 2017, 12:01am (Midnight) Closing date : 31 March 2035, 11:59pm (Midnight)";

  it("takes the date after the closing label, not the opening date before it", () => {
    expect(extractDeadline(page)).toMatchObject({ iso: "2035-03-31", status: "found" });
  });

  it("takes the date after the opening label", () => {
    expect(extractOpeningDate(page)).toMatchObject({
      iso: "2017-03-08",
      status: "found",
    });
  });

  it("still reads a date printed before its label", () => {
    expect(extractDeadline("31 March 2035 (closing date)")).toMatchObject({
      iso: "2035-03-31",
    });
  });
});
