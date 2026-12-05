import { describe, expect, it } from "vitest";

import { documentFromHtml } from "@/modules/discovery/extraction/document";
import {
  extractOpportunity,
  locateExcerpt,
} from "@/modules/discovery/extraction/extract";
import { extractMoney, sentenceAround } from "@/modules/discovery/normalisation/money";

const TEXT = [
  "The programme awards up to NGN 5,000,000 per beneficiary.",
  "A total programme pool of NGN 250,000,000 is available.",
  "Awards range from NGN 500,000 to NGN 2,000,000 depending on the tier.",
].join(" ");

describe("money qualifiers", () => {
  it("keeps the sentence around each amount verbatim", () => {
    const money = extractMoney(TEXT);
    expect(money.amounts.length).toBeGreaterThan(0);
    for (const amount of money.amounts) {
      expect(amount.context.length).toBeGreaterThan(0);
      expect(TEXT).toContain(amount.context);
    }
  });

  it("reads a per-beneficiary cap as per_beneficiary, not as a range maximum", () => {
    const money = extractMoney(
      "The programme awards up to NGN 5,000,000 per beneficiary.",
    );
    const amount = money.amounts.find((row) => row.minorUnits === 500_000_000);
    expect(amount?.qualifier).toBe("per_beneficiary");
    expect(amount?.currencyCode).toBe("NGN");
  });

  it("reads a pool figure as a programme pool", () => {
    const money = extractMoney("A total programme pool of NGN 250,000,000 is available.");
    const amount = money.amounts.find((row) => row.minorUnits === 25_000_000_000);
    expect(amount?.qualifier).toBe("programme_pool");
  });

  it("does not round a stated figure", () => {
    const money = extractMoney("Grants of NGN 1,234,567 are available.");
    expect(money.amounts.some((row) => row.minorUnits === 123_456_700)).toBe(true);
  });

  it("leaves qualifier null when the sentence states none", () => {
    const money = extractMoney("The award is NGN 3,000,000.");
    expect(money.amounts[0]?.qualifier).toBeNull();
  });
});

function page(body: string): string {
  return `<!doctype html><html><head><title>Grant | Funder</title></head><body><h1>Grant</h1>${body}</body></html>`;
}

describe("sentenceAround", () => {
  it("returns the sentence that contains the offset", () => {
    const text =
      "Awards are made twice a year. A total programme pool of NGN 250,000,000 is available. Apply early.";
    const { excerpt } = sentenceAround(text, text.indexOf("250,000,000"), 12);
    expect(excerpt).toContain("total programme pool");
    expect(excerpt).not.toContain("Apply early");
  });
});

describe("funding statements", () => {
  it("keeps every distinct figure with its own wording", () => {
    const extracted = extractOpportunity(
      documentFromHtml(page(`<p>${TEXT}</p>`), "https://example.org/grant"),
    );
    const statements = extracted.funding.statements;
    const amounts = statements.map((row) => row.amountMinor);
    expect(amounts).toContain(500_000_000);
    expect(amounts).toContain(25_000_000_000);
    for (const statement of statements) {
      expect(statement.currencyCode).toBe("NGN");
      expect(statement.wording.length).toBeGreaterThan(0);
      expect(statement.wording).toMatch(/NGN\s?[\d,]+/);
    }
  });

  it("reports an empty statement list when no amount is stated", () => {
    const extracted = extractOpportunity(
      documentFromHtml(
        page("<p>Funding details are confirmed on request from the funder.</p>"),
        "https://example.org/unstated",
      ),
    );
    expect(extracted.funding.statements).toEqual([]);
    expect(extracted.funding.kind.status).toBe("not_stated");
  });
});

describe("locateExcerpt", () => {
  it("returns the supporting sentence with character offsets", () => {
    const excerpt = locateExcerpt(TEXT, "total programme pool of NGN 250,000,000");
    expect(excerpt).not.toBeNull();
    expect(excerpt!.excerpt).toContain("250,000,000");
    expect(TEXT.slice(excerpt!.start, excerpt!.end)).toContain("programme pool");
  });

  it("returns null when the wording is not in the text", () => {
    expect(locateExcerpt(TEXT, "nothing like this appears")).toBeNull();
  });

  it("refuses a needle too short to cite", () => {
    expect(locateExcerpt(TEXT, "NG")).toBeNull();
  });
});

describe("a scheme figure is never the award", () => {
  const page = (text: string) =>
    extractOpportunity(
      documentFromHtml(
        `<html><head><title>Test Fund</title></head><body><p>${text}</p></body></html>`,
        "https://example.org/fund",
      ),
    );

  it("keeps a pool out of the award columns when an award follows it", () => {
    const extraction = page(
      "A total programme pool of NGN 250,000,000 is available. Awards of up to NGN 5,000,000 per beneficiary are offered.",
    );

    expect(extraction.funding.maxMinor.value).toBe(500_000_000);
    expect(extraction.funding.maxMinor.value).not.toBe(25_000_000_000);
    expect(extraction.funding.statements.map((s) => s.kind)).toContain("programme_pool");
  });

  it("leaves the award columns empty when the page states only a pool", () => {
    const extraction = page(
      "A total programme pool of NGN 250,000,000 is available this year.",
    );

    expect(extraction.funding.minMinor.value).toBeNull();
    expect(extraction.funding.maxMinor.value).toBeNull();
    expect(extraction.funding.fixedMinor.value).toBeNull();
    expect(extraction.funding.statements).toHaveLength(1);
    expect(extraction.funding.statements[0]?.kind).toBe("programme_pool");
  });

  it("never presents a project-cost ceiling as a grant", () => {
    const extraction = page(
      "The maximum project cost is NGN 20,000,000. Grants of up to NGN 4,000,000 are available.",
    );

    expect(extraction.funding.maxMinor.value).toBe(400_000_000);
    expect(extraction.funding.statements.map((s) => s.kind)).toContain(
      "maximum_project_cost",
    );
  });

  it("reads a total programme budget as its own kind, not as a pool", () => {
    const money = extractMoney("The total programme budget is NGN 2,000,000,000.");
    expect(money.amounts[0]?.qualifier).toBe("programme_budget");

    const extraction = page("The total programme budget is NGN 2,000,000,000.");
    expect(extraction.funding.statements[0]?.kind).toBe("programme_budget");
    expect(extraction.funding.fixedMinor.value).toBeNull();
  });

  it("reports two different awards as ambiguous rather than picking one", () => {
    const extraction = page(
      "Grants of up to NGN 5,000,000 are offered. Awards of up to NGN 9,000,000 are offered to cooperatives.",
    );

    expect(extraction.funding.maxMinor.status).toBe("ambiguous");
    expect(extraction.funding.maxMinor.value).toBeNull();
  });
});
