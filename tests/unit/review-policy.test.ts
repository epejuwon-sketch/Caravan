import { describe, expect, it } from "vitest";

import { classifyChange } from "@/modules/review/changes";
import { evaluateChecklist } from "@/modules/review/verification";
import { freshnessOf, isPublishablyFresh } from "@/modules/review/shared";
import type { OpportunityEvidence, VerificationItem } from "@/modules/database/schema";

function evidence(overrides: Partial<OpportunityEvidence>): OpportunityEvidence {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    opportunityId: "00000000-0000-4000-8000-000000000002",
    sourceId: "00000000-0000-4000-8000-000000000003",
    claim: "deadline",
    valueText: "31 March 2027",
    excerpt: "Applications close on 31 March 2027.",
    sourceLocation: "Deadlines",
    status: "accepted",
    capturedAt: new Date("2026-06-01T00:00:00Z"),
    reviewerUserId: null,
    reviewedAt: null,
    reviewerNote: null,
    ...overrides,
  } as OpportunityEvidence;
}

describe("change classification", () => {
  it("treats money, dates, eligibility and application details as material", () => {
    for (const field of [
      "deadline.value",
      "funding.maxMinor",
      "countries.value",
      "applicantTypes.value",
      "applicationUrl.value",
      "providerName.value",
    ]) {
      const result = classifyChange([field]);
      expect(result.impact, field).toBe("material");
      expect(result.claims.length).toBeGreaterThan(0);
    }
  });

  it("treats excerpts and warnings as presentational", () => {
    const result = classifyChange(["excerpt", "warnings", "sourceUpdatedAt"]);
    expect(result.impact).toBe("non_material");
    expect(result.claims).toEqual([]);
  });

  it("treats an unknown field as material", () => {
    expect(classifyChange(["someNewField.value"]).impact).toBe("material");
  });

  it("marks one material field in a mixed change as material", () => {
    const result = classifyChange(["excerpt", "deadline.value"]);
    expect(result.impact).toBe("material");
    expect(result.claims).toEqual(["deadline"]);
  });
});

describe("verification checklist", () => {
  const accepted = [
    evidence({ id: "00000000-0000-4000-8000-000000000011", claim: "provider_identity" }),
    evidence({ id: "00000000-0000-4000-8000-000000000012", claim: "programme_purpose" }),
    evidence({ id: "00000000-0000-4000-8000-000000000013", claim: "award_amount" }),
    evidence({ id: "00000000-0000-4000-8000-000000000014", claim: "eligible_countries" }),
    evidence({ id: "00000000-0000-4000-8000-000000000015", claim: "deadline" }),
    evidence({ id: "00000000-0000-4000-8000-000000000016", claim: "application_url" }),
    evidence({ id: "00000000-0000-4000-8000-000000000017", claim: "availability" }),
  ];

  const base = {
    opportunityId: "00000000-0000-4000-8000-000000000002",
    lastSourceCheckedAt: new Date(),
    evidence: accepted,
  };

  type ChecklistItem = {
    key: VerificationItem;
    status: "satisfied" | "not_applicable" | "failed";
    evidenceId?: string | null;
    note?: string;
  };

  function items(
    overrides: Partial<Record<VerificationItem, Partial<ChecklistItem>>> = {},
  ): { items: ChecklistItem[] } {
    const rows: [VerificationItem, string][] = [
      ["provider_identity", accepted[0]!.id],
      ["programme_identity", accepted[1]!.id],
      ["funding", accepted[2]!.id],
      ["eligibility", accepted[3]!.id],
      ["dates", accepted[4]!.id],
      ["application", accepted[5]!.id],
      ["availability", accepted[6]!.id],
    ];
    return {
      items: rows.map(([key, evidenceId]) => ({
        key,
        status: "satisfied",
        evidenceId,
        ...overrides[key],
      })),
    };
  }

  it("accepts a complete checklist backed by accepted claims", () => {
    const result = evaluateChecklist(items(), base);
    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
  });

  it("reports a missing item", () => {
    const checklist = items();
    checklist.items.pop();
    const result = evaluateChecklist(checklist, base);
    expect(result.ok).toBe(false);
    expect(result.problems.join(" ")).toContain("has not been assessed");
  });

  it("reports a duplicate item", () => {
    const checklist = items();
    checklist.items.push(checklist.items[0]!);
    const result = evaluateChecklist(checklist, base);
    expect(result.problems.join(" ")).toContain("appears more than once");
  });

  it("refuses to waive a required item", () => {
    const result = evaluateChecklist(
      items({
        provider_identity: {
          status: "not_applicable",
          evidenceId: null,
          note: "Could not find the funder name anywhere.",
        },
      }),
      base,
    );
    expect(result.problems.join(" ")).toContain("cannot be waived");
  });

  it("allows waiving an optional item with a written reason", () => {
    const result = evaluateChecklist(
      items({
        funding: {
          status: "not_applicable",
          evidenceId: null,
          note: "The page states that the amount is negotiated per applicant.",
        },
      }),
      base,
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a claim that is not accepted", () => {
    const pending = evidence({
      id: "00000000-0000-4000-8000-000000000099",
      claim: "deadline",
      status: "pending",
    });
    const result = evaluateChecklist(
      items({ dates: { status: "satisfied", evidenceId: pending.id } }),
      {
        ...base,
        evidence: [...accepted, pending],
      },
    );
    expect(result.problems.join(" ")).toContain("not been accepted");
  });

  it("refuses a claim of the wrong kind", () => {
    const result = evaluateChecklist(
      items({ dates: { status: "satisfied", evidenceId: accepted[2]!.id } }),
      base,
    );
    expect(result.problems.join(" ")).toContain("wrong kind");
  });

  it("refuses evidence that belongs to another record", () => {
    const result = evaluateChecklist(
      items({
        dates: {
          status: "satisfied",
          evidenceId: "00000000-0000-4000-8000-000000000777",
        },
      }),
      base,
    );
    expect(result.problems.join(" ")).toContain("does not belong");
  });

  it("blocks on a failed item", () => {
    const result = evaluateChecklist(items({ dates: { status: "failed" } }), base);
    expect(result.problems.join(" ")).toContain("failed its check");
  });

  it("lets availability rest on a recent source check with a note", () => {
    const checklist = items({
      availability: {
        status: "satisfied",
        evidenceId: null,
        note: "The official page still lists the programme as open today.",
      },
    });
    expect(evaluateChecklist(checklist, base).ok).toBe(true);

    const stale = evaluateChecklist(checklist, {
      ...base,
      lastSourceCheckedAt: new Date(Date.now() - 90 * 86_400_000),
    });
    expect(stale.ok).toBe(false);
  });
});

describe("freshness", () => {
  const now = new Date("2026-12-03T00:00:00Z");

  it("classifies recent, due and overdue checks", () => {
    expect(
      freshnessOf({
        lastCheckedAt: new Date("2026-12-01T00:00:00Z"),
        sourceStatus: "active",
        hasOpenMaterialChange: false,
        hasOpenRecheck: false,
        now,
      }),
    ).toBe("fresh");
    expect(
      freshnessOf({
        lastCheckedAt: new Date("2026-10-20T00:00:00Z"),
        sourceStatus: "active",
        hasOpenMaterialChange: false,
        hasOpenRecheck: false,
        now,
      }),
    ).toBe("due");
    expect(
      freshnessOf({
        lastCheckedAt: new Date("2026-01-01T00:00:00Z"),
        sourceStatus: "active",
        hasOpenMaterialChange: false,
        hasOpenRecheck: false,
        now,
      }),
    ).toBe("overdue");
  });

  it("prioritises an open material change over the clock", () => {
    expect(
      freshnessOf({
        lastCheckedAt: now,
        sourceStatus: "active",
        hasOpenMaterialChange: true,
        hasOpenRecheck: false,
        now,
      }),
    ).toBe("material_change");
  });

  it("treats an unreachable source as unavailable, not fresh", () => {
    const state = freshnessOf({
      lastCheckedAt: now,
      sourceStatus: "unreachable",
      hasOpenMaterialChange: false,
      hasOpenRecheck: false,
      now,
    });
    expect(state).toBe("unavailable");
    expect(isPublishablyFresh(state)).toBe(false);
  });

  it("allows publication for fresh and due sources only", () => {
    expect(isPublishablyFresh("fresh")).toBe(true);
    expect(isPublishablyFresh("due")).toBe(true);
    expect(isPublishablyFresh("overdue")).toBe(false);
  });
});
