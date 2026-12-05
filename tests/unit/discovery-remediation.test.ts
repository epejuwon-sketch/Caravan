import { describe, expect, it } from "vitest";

import { extractOpportunity } from "@/modules/discovery/extraction/extract";
import { documentFromHtml } from "@/modules/discovery/extraction/document";
import {
  planDraftRemediation,
  type DraftSnapshot,
} from "@/modules/discovery/remediation";

function draft(overrides: Partial<DraftSnapshot> = {}): DraftSnapshot {
  return {
    id: "draft-1",
    title: "Old title",
    opportunityType: "grant",
    financialInstrument: "grant",
    fundingStructure: "grant",
    currencyCode: "NGN",
    fundingMinMinor: null,
    fundingMaxMinor: null,
    fixedAwardMinor: null,
    opensAt: null,
    closesAt: null,
    amounts: [],
    ...overrides,
  };
}

function page(html: string, text: string) {
  return extractOpportunity(documentFromHtml(html, "https://example.org/call"));
}

describe("draft remediation planning", () => {
  it("reports no change when the page agrees with the draft", () => {
    const extraction = page(
      "<html><body><h1>Skills Grant</h1><p>Closing date: 30 June 2027.</p></body></html>",
      "",
    );
    const plan = planDraftRemediation({
      draft: draft({
        title: "Skills Grant",
        closesAt: new Date("2027-06-30T00:00:00.000Z"),
      }),
      extraction,
    });
    expect(plan.patch).toEqual({});
    expect(plan.amountsChanged).toBe(false);
    expect(plan.blocker).toBeNull();
  });

  it("writes a value the page now states", () => {
    const extraction = page(
      "<html><body><h1>Skills Grant</h1><p>Closing date: 30 June 2027.</p></body></html>",
      "",
    );
    const plan = planDraftRemediation({ draft: draft(), extraction });
    expect(plan.patch.title).toBe("Skills Grant");
    expect((plan.patch.closesAt as Date).toISOString().slice(0, 10)).toBe("2027-06-30");
  });

  it("leaves a field the page no longer states alone rather than clearing it", () => {
    const extraction = page("<html><body><h1>Skills Grant</h1></body></html>", "");
    const plan = planDraftRemediation({
      draft: draft({ closesAt: new Date("2027-06-30T00:00:00.000Z") }),
      extraction,
    });
    expect(plan.patch.closesAt).toBeUndefined();
  });

  it("refuses a page whose opening date lands after its closing date", () => {
    const extraction = page(
      "<html><body><h1>Skills Grant</h1><p>Opening date: 1 August 2027. Closing date: 30 June 2027.</p></body></html>",
      "",
    );
    const plan = planDraftRemediation({ draft: draft(), extraction });
    expect(plan.blocker).toMatch(/opening date/);
  });

  it("replaces a statement the page has restated, and only that set", () => {
    const extraction = page(
      "<html><body><h1>Skills Grant</h1><p>Grants of up to ₦5,000,000 are available.</p></body></html>",
      "",
    );
    const plan = planDraftRemediation({
      draft: draft({
        title: "Skills Grant",
        amounts: [
          {
            kind: "maximum",
            amountMinor: 300_000_000,
            currencyCode: "NGN",
            tierLabel: null,
            qualifier: null,
            sourceWording: "Grants of up to ₦3,000,000 are available.",
            sortOrder: 0,
          },
        ],
      }),
      extraction,
    });
    expect(plan.amountsChanged).toBe(true);
    expect(plan.amounts.map((row) => row.amountMinor)).toEqual([500_000_000]);
  });

  it("keeps the existing statements when the page states no figure", () => {
    const extraction = page("<html><body><h1>Skills Grant</h1></body></html>", "");
    const stored = {
      kind: "maximum" as const,
      amountMinor: 300_000_000,
      currencyCode: "NGN",
      tierLabel: null,
      qualifier: null,
      sourceWording: "Grants of up to ₦3,000,000 are available.",
      sortOrder: 0,
    };
    const plan = planDraftRemediation({
      draft: draft({ title: "Skills Grant", amounts: [stored] }),
      extraction,
    });
    expect(plan.amountsChanged).toBe(false);
    expect(plan.amounts).toEqual([stored]);
  });

  it("moves the instrument with a corrected type", () => {
    const extraction = page(
      "<html><body><h1>Equipment Loan Fund</h1><p>Apply for a loan of up to ₦2,000,000.</p></body></html>",
      "",
    );
    const plan = planDraftRemediation({ draft: draft(), extraction });
    expect(plan.patch.opportunityType).toBe("loan");
    expect(plan.patch.financialInstrument).toBe("loan");
    expect(plan.patch.fundingStructure).toBe("loan");
  });

  it("is idempotent: planning against its own result yields no change", () => {
    const extraction = page(
      "<html><body><h1>Skills Grant</h1><p>Closing date: 30 June 2027. Grants of up to ₦5,000,000.</p></body></html>",
      "",
    );
    const first = planDraftRemediation({ draft: draft(), extraction });
    const applied = draft({
      ...(first.patch as Partial<DraftSnapshot>),
      amounts: first.amounts,
    });
    const second = planDraftRemediation({ draft: applied, extraction });
    expect(second.patch).toEqual({});
    expect(second.amountsChanged).toBe(false);
  });
});
