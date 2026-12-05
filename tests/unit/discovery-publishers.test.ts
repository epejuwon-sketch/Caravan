import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  evaluatePublisherPage,
  extractTiers,
  matchesOpportunityUrl,
  PUBLISHER_RULES,
  publisherRuleForSource,
  publisherRuleForUrl,
} from "@/modules/discovery/publishers";
import {
  classifyPageType,
  isRefusedPageType,
} from "@/modules/discovery/publishers/page-type";
import {
  assessCandidate,
  looksLikePageChrome,
} from "@/modules/discovery/publishers/quality";
import { extractPublisherContent } from "@/modules/discovery/publishers/content";
import { extractOpportunity } from "@/modules/discovery/extraction/extract";
import { boiRule } from "@/modules/discovery/publishers/rules/boi";
import { lsetfRule } from "@/modules/discovery/publishers/rules/lsetf";

const FIXTURES = path.join(process.cwd(), "tests/fixtures/publishers");

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), "utf8");
}

const LSETF_URL = "https://lsetf.ng/content/msme-loan-programme";
const BOI_MSMES_URL = "https://www.boi.ng/who-we-serve/msmes/";
const BOI_ADAPTATION_URL = "https://www.boi.ng/sustainability/adaptation-fund/";
const BOI_NEWS_URL =
  "https://www.boi.ng/boi-sustainability-conference-2026-green-finance/";
const BOI_SECTOR_URL = "https://www.boi.ng/sector/agro-processing/";

describe("publisher rule registry", () => {
  it("resolves a rule by source slug and by URL", () => {
    expect(publisherRuleForSource("lagos-state-employment-trust-fund")?.id).toBe("lsetf");
    expect(publisherRuleForSource("bank-of-industry")?.id).toBe("boi");
    expect(publisherRuleForSource("find-a-grant-uk")).toBeNull();
    expect(publisherRuleForUrl(BOI_MSMES_URL)?.id).toBe("boi");
    expect(publisherRuleForUrl("https://example.org/x")).toBeNull();
  });

  it("versions every rule and keeps ids unique", () => {
    const ids = PUBLISHER_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of PUBLISHER_RULES) {
      expect(rule.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(rule.domains.length).toBeGreaterThan(0);
      expect(rule.notes.length).toBeGreaterThan(20);
    }
  });

  it("uses only static regexes, so a lookup cannot change behaviour", () => {
    const patterns = PUBLISHER_RULES.flatMap((rule) => [
      ...rule.opportunityUrlPatterns,
      ...rule.excludedUrlPatterns,
      ...rule.applicationPortalPatterns,
      ...rule.content.regions,
      ...rule.content.exclude,
      ...rule.pageTypeSignals.news,
      ...rule.pageTypeSignals.event,
      ...rule.pageTypeSignals.report,
      ...rule.pageTypeSignals.corporate,
      ...rule.funding.ratePatterns,
      ...rule.dates.historicalCycle,
      ...rule.applicationLink.text,
      ...rule.title.strip,
    ]);
    for (const pattern of patterns) expect(pattern.flags).not.toContain("g");
  });
});

describe("URL selection", () => {
  it("accepts only the pages a rule names", () => {
    expect(matchesOpportunityUrl(lsetfRule, LSETF_URL)).toBe(true);
    expect(matchesOpportunityUrl(lsetfRule, "https://lsetf.ng/beneficiaries")).toBe(
      false,
    );
    expect(matchesOpportunityUrl(boiRule, BOI_ADAPTATION_URL)).toBe(true);
    // A category hub is not one opportunity, so it is never followed.
    expect(matchesOpportunityUrl(boiRule, BOI_MSMES_URL)).toBe(false);
  });

  it("refuses news, awards, the sector shells and the application portals", () => {
    expect(matchesOpportunityUrl(boiRule, BOI_NEWS_URL)).toBe(false);
    expect(
      matchesOpportunityUrl(boiRule, "https://www.boi.ng/awards-and-recognition/"),
    ).toBe(false);
    expect(matchesOpportunityUrl(boiRule, BOI_SECTOR_URL)).toBe(false);
    expect(matchesOpportunityUrl(boiRule, "https://onlineportal.boi.ng/")).toBe(false);
    expect(
      matchesOpportunityUrl(
        boiRule,
        "https://www.boi.ng/boi-250-billion-series-1-bond-issuance/",
      ),
    ).toBe(false);
  });
});

describe("LSETF extraction", () => {
  const page = evaluatePublisherPage({
    rule: lsetfRule,
    html: fixture("lsetf-msme.html"),
    url: LSETF_URL,
  });

  it("names the programme from the page heading, not the site title", () => {
    expect(page.document.title).toBe("MSME Loan Programme");
    expect(page.content.title).toBe("MSME Loan Programme");
  });

  it("keeps the programme body and drops navigation, banner and footer", () => {
    const text = page.content.text;
    expect(text).toContain("The LSETF Loan Programme aims to create affordable access");
    expect(text).not.toContain("Skip to content");
    expect(text).not.toContain("We use cookies");
    expect(text).not.toContain("Who We Are");
    expect(text).not.toContain("Privacy Policy");
    expect(text).not.toContain("Testimonials");
    expect(text.length).toBeGreaterThan(300);
  });

  it("is classified as a programme page", () => {
    expect(page.pageType.type).toBe("programme");
    expect(isRefusedPageType(page.pageType.type)).toBe(false);
  });

  it("reads the named tiers with their own ranges and per-unit wording", () => {
    const tiers = extractTiers(lsetfRule, page.content);
    expect(tiers).toHaveLength(3);
    expect(tiers[0]).toMatchObject({
      label: "LSETF Micro Enterprise Loan",
      minMinor: 5_000_000,
      maxMinor: 50_000_000,
      currencyCode: "NGN",
      perUnit: "per person",
    });
    expect(tiers[1]?.maxMinor).toBe(25_000_000);
    expect(tiers[2]?.perUnit).toBe("per business");
    expect(tiers[2]?.minMinor).toBe(50_000_000);
  });

  it("never collapses the tiers into one award", () => {
    const extraction = extractOpportunity(page.document, {
      tiers: page.tiers,
      rates: page.rates,
    });
    expect(extraction.funding.tiers).toHaveLength(3);
    expect(extraction.funding.kind.status).toBe("ambiguous");
    expect(extraction.funding.fixedMinor.value).toBeNull();
  });

  it("classifies the instrument as a loan, with its evidence", () => {
    const extraction = extractOpportunity(page.document, {
      tiers: page.tiers,
      rates: page.rates,
    });
    expect(extraction.opportunityType.value).toBe("loan");
    expect(extraction.funding.instrument.basis).toBe("instrument");
    expect(extraction.funding.instrument.evidence).toMatch(/loan|interest/i);
  });

  it("records the stated rates separately from any award", () => {
    const kinds = page.rates.map((rate) => `${rate.kind}:${rate.percent}`);
    expect(kinds).toContain("interest_rate:9");
    expect(kinds).toContain("equity_contribution:5");
  });

  it("links the application portal without treating it as a page to fetch", () => {
    const extraction = extractOpportunity(page.document, { tiers: page.tiers });
    expect(extraction.applicationUrl.value).toBe("https://loans.lsetf.ng/");
    expect(matchesOpportunityUrl(lsetfRule, "https://loans.lsetf.ng/")).toBe(false);
  });

  it("states no deadline, so none is invented", () => {
    const extraction = extractOpportunity(page.document, { tiers: page.tiers });
    expect(extraction.deadline.status).toBe("not_stated");
    expect(extraction.rollingDeadline.status).toBe("not_stated");
  });

  it("passes the quality gate with a real description", () => {
    const extraction = extractOpportunity(page.document, {
      tiers: page.tiers,
      rates: page.rates,
    });
    const assessment = assessCandidate({
      rule: lsetfRule,
      content: page.content,
      extraction,
      pageType: page.pageType,
      today: "2026-12-05",
    });
    expect(assessment.passed).toBe(true);
    expect(assessment.rejectionReasons).toEqual([]);
    expect(assessment.checks.find((check) => check.id === "provenance")?.status).toBe(
      "pass",
    );
  });
});

describe("Bank of Industry extraction", () => {
  it("identifies a genuine programme page and keeps its body", () => {
    const page = evaluatePublisherPage({
      rule: boiRule,
      html: fixture("boi-adaptation-fund.html"),
      url: BOI_ADAPTATION_URL,
    });
    expect(page.pageType.type).toBe("programme");
    expect(page.document.title).toBe("Adaptation Fund");
    expect(page.content.text).toContain("Requests for Expressions of Interest");
    expect(page.content.text).not.toContain("Privacy Policy");
    expect(page.content.text).not.toContain("© Bank of Industry");

    const extraction = extractOpportunity(page.document);
    expect(extraction.funding.instrument.components.map((c) => c.instrument)).toEqual(
      expect.arrayContaining(["loan", "grant"]),
    );
    expect(extraction.deadline.value).toBe("2026-12-15");
    expect(extraction.funding.kind.status).toBe("not_stated");

    const assessment = assessCandidate({
      rule: boiRule,
      content: page.content,
      extraction,
      pageType: page.pageType,
      today: "2026-12-05",
    });
    expect(assessment.passed).toBe(true);
  });

  it("refuses a news article that mentions a funding facility", () => {
    const page = evaluatePublisherPage({
      rule: boiRule,
      html: fixture("boi-news.html"),
      url: BOI_NEWS_URL,
    });
    expect(page.pageType.type).toBe("news");
    expect(isRefusedPageType(page.pageType.type)).toBe(true);

    const extraction = extractOpportunity(page.document);
    const assessment = assessCandidate({
      rule: boiRule,
      content: page.content,
      extraction,
      pageType: page.pageType,
      today: "2026-12-05",
    });
    expect(assessment.passed).toBe(false);
    expect(assessment.rejectionReasons).toContain("page_type");
  });

  it("refuses a sector shell whose body is the heading alone", () => {
    const page = evaluatePublisherPage({
      rule: boiRule,
      html: fixture("boi-sector-shell.html"),
      url: BOI_SECTOR_URL,
    });
    const extraction = extractOpportunity(page.document);
    const assessment = assessCandidate({
      rule: boiRule,
      content: page.content,
      extraction,
      pageType: page.pageType,
      today: "2026-12-05",
    });
    expect(assessment.passed).toBe(false);
    expect(assessment.rejectionReasons).toContain("content");
  });

  it("classifies an unrecognised structure as unknown, never as a programme", () => {
    const page = evaluatePublisherPage({
      rule: boiRule,
      html: fixture("boi-msmes.html"),
      url: "https://www.boi.ng/some/unlisted/page/",
    });
    expect(page.pageType.type).toBe("unknown");
    expect(isRefusedPageType(page.pageType.type)).toBe(true);
  });
});

describe("page chrome detection", () => {
  it("treats a navigation list as chrome", () => {
    expect(looksLikePageChrome("Who We Are What We Offer Media Events Careers")).toBe(
      true,
    );
    expect(looksLikePageChrome("Skip to content")).toBe(true);
  });

  it("does not treat a programme paragraph as chrome", () => {
    expect(
      looksLikePageChrome(
        "The LSETF Loan Programme aims to create affordable access to funding for small businesses to grow and expand.",
      ),
    ).toBe(false);
  });
});

describe("content region extraction", () => {
  it("reports when no region matched instead of pretending it did", () => {
    const content = extractPublisherContent(
      "<html><body><p>only text</p></body></html>",
      "https://www.boi.ng/who-we-serve/msmes/",
      boiRule,
    );
    expect(content.usedWholeDocument).toBe(true);
    expect(content.length).toBeGreaterThan(0);
  });

  it("keeps a heading that sits outside the region", () => {
    const content = extractPublisherContent(
      fixture("lsetf-msme.html"),
      LSETF_URL,
      lsetfRule,
    );
    expect(content.headings).toContain("MSME Loan Programme");
  });
});

describe("page-type classification", () => {
  it("classifies an application portal by URL before anything else", () => {
    const content = extractPublisherContent(
      fixture("boi-msmes.html"),
      "https://onlineportal.boi.ng/",
      boiRule,
    );
    const pageType = classifyPageType(boiRule, content);
    expect(pageType.type).toBe("application_portal");
  });

  it("refuses a category hub that lists many products as one page", () => {
    // Live `/who-we-serve/msmes/` names fifteen products in its own headings.
    const content = extractPublisherContent(
      fixture("boi-msmes.html"),
      "https://www.boi.ng/who-we-serve/msmes/",
      boiRule,
    );
    const pageType = classifyPageType(boiRule, content);
    expect(pageType.type).toBe("listing");
    expect(pageType.reasons[0]).toContain("url_hub");
  });

  it("accepts a single-programme page as a programme", () => {
    const content = extractPublisherContent(
      fixture("boi-adaptation-fund.html"),
      "https://www.boi.ng/sustainability/adaptation-fund/",
      boiRule,
    );
    expect(classifyPageType(boiRule, content).type).toBe("programme");
  });
});
