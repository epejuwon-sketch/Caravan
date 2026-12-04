import { describe, expect, it } from "vitest";

import { deriveChecklist } from "@/modules/applications/checklist";
import {
  allowedTransitions,
  canTransition,
  isTerminal,
  label,
  requiresSubmission,
  REVIEW_DECISION_TARGETS,
} from "@/modules/applications/lifecycle";
import {
  assertAmountMinor,
  budgetTotals,
  disbursementTotals,
  formatMinorUnits,
  MoneyError,
  multiplyQuantity,
  parseDecimalToMinor,
} from "@/modules/applications/money";

describe("application lifecycle", () => {
  it("keeps applicant and reviewer transitions apart", () => {
    expect(canTransition("draft", "preparing", "applicant")).toBe(true);
    expect(canTransition("draft", "preparing", "reviewer")).toBe(false);
    expect(canTransition("submitted", "acknowledged", "applicant")).toBe(false);
    expect(canTransition("submitted", "acknowledged", "reviewer")).toBe(true);
  });

  it("offers no applicant transitions out of a terminal state", () => {
    for (const status of ["awarded", "rejected", "withdrawn", "closed"] as const) {
      expect(isTerminal(status)).toBe(true);
      expect(allowedTransitions(status, "applicant")).toEqual([]);
    }
    // Only a reviewer may close a decided record; nothing reopens it.
    expect(allowedTransitions("awarded", "reviewer")).toEqual(["closed"]);
    expect(allowedTransitions("closed", "reviewer")).toEqual([]);
  });

  it("never treats an applicant transition as a decision", () => {
    const decisionStates = new Set<string>(Object.values(REVIEW_DECISION_TARGETS));
    for (const status of [
      "acknowledged",
      "under_review",
      "offer_received",
      "awarded",
      "rejected",
    ] as const) {
      expect(decisionStates.has(status)).toBe(true);
      expect(canTransition("ready_to_submit", status, "applicant")).toBe(false);
    }
  });

  it("marks post-submission states as requiring a submission", () => {
    expect(requiresSubmission("submitted")).toBe(true);
    expect(requiresSubmission("draft")).toBe(false);
    expect(label("ready_to_submit")).toBe("Ready to submit");
  });
});

describe("application money", () => {
  it("parses decimals without floating-point drift", () => {
    expect(parseDecimalToMinor("1,234.50")).toBe(123_450);
    expect(parseDecimalToMinor("0.01")).toBe(1);
    expect(() => parseDecimalToMinor("1.234")).toThrow(MoneyError);
    expect(() => parseDecimalToMinor("-5")).toThrow(MoneyError);
  });

  it("rounds quantity multiplication half away from zero", () => {
    expect(multiplyQuantity(100, "2.5")).toBe(250);
    expect(multiplyQuantity(1, "0.500")).toBe(1);
    expect(multiplyQuantity(3, "0.500")).toBe(2);
    expect(() => multiplyQuantity(100, "0")).toThrow(MoneyError);
    expect(() => multiplyQuantity(100, "1.2345")).toThrow(MoneyError);
  });

  it("rejects fractional and negative amounts", () => {
    expect(() => assertAmountMinor(1.5)).toThrow(MoneyError);
    expect(() => assertAmountMinor(-1)).toThrow(MoneyError);
    expect(assertAmountMinor(0)).toBe(0);
  });

  it("totals budget lines by contribution", () => {
    expect(
      budgetTotals([
        { contribution: "requested", totalMinor: 1_000 },
        { contribution: "applicant", totalMinor: 250 },
        { contribution: "requested", totalMinor: 500 },
      ]),
    ).toEqual({ requested: 1_500, applicant: 250, other: 0, total: 1_750 });
  });

  it("keeps planned, confirmed and received money separate", () => {
    expect(
      disbursementTotals([
        { status: "planned", amountMinor: 400 },
        { status: "confirmed", amountMinor: 600 },
        { status: "received", amountMinor: 200 },
      ]),
    ).toEqual({ planned: 400, confirmed: 600, received: 200 });
  });

  it("formats minor units for display", () => {
    expect(formatMinorUnits(123_450, "NGN")).toContain("1,234.50");
  });
});

describe("application checklist", () => {
  it("never marks a document requirement as done", () => {
    const items = deriveChecklist({
      status: "draft",
      eligibility: null,
      readiness: null,
      requiredDocuments: [
        { label: "Registration certificate", applicantTypeSlug: null, mandatory: true },
      ],
      questions: [],
      budget: { itemCount: 0, requestedAmountMinor: null },
    });
    const documentItem = items.find((item) => item.source === "documents");
    expect(documentItem?.status).toBe("blocked");
  });

  it("completes a question only when its response is ready", () => {
    const items = deriveChecklist({
      status: "draft",
      eligibility: null,
      readiness: null,
      requiredDocuments: [],
      questions: [
        { id: "q1", prompt: "Why us?", required: true, responseStatus: "draft" },
        { id: "q2", prompt: "Budget?", required: true, responseStatus: "ready" },
      ],
      budget: { itemCount: 2, requestedAmountMinor: 100_000 },
    });
    expect(items.find((item) => item.id.includes("q1"))?.status).toBe("todo");
    expect(items.find((item) => item.id.includes("q2"))?.status).toBe("done");
  });

  it("reports submission as done once submitted", () => {
    const items = deriveChecklist({
      status: "submitted",
      eligibility: null,
      readiness: null,
      requiredDocuments: [],
      questions: [],
      budget: { itemCount: 0, requestedAmountMinor: null },
    });
    const submission = items.find((item) => item.source === "submission");
    expect(submission?.status).toBe("done");
  });
});
