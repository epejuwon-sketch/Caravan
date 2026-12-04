import { describe, expect, it } from "vitest";

import {
  classifyFreshness,
  DEFAULT_FRESHNESS_POLICY,
  policyDaysFor,
} from "@/modules/review/evidence-freshness";
import {
  evaluateFieldCoverage,
  type FieldCoverageInput,
} from "@/modules/review/field-coverage";
import type { EvidenceClaim, EvidenceStatus } from "@/modules/database/schema";

const base: FieldCoverageInput = {
  providerName: "Lagos State Employment Trust Fund",
  financialInstrument: "loan",
  fundingMinMinor: null,
  fundingMaxMinor: null,
  fixedAwardMinor: null,
  currencyCode: null,
  geographicScope: "national",
  geographicRestrictions: null,
  rollingDeadline: false,
  opensAt: null,
  closesAt: null,
  applicationUrl: "https://loans.example.ng/",
  applicationInstructions: null,
  lastSourceCheckedAt: null,
};

function stateOf(
  input: Partial<FieldCoverageInput>,
  evidence: { claim: EvidenceClaim; status: EvidenceStatus }[] = [],
  conflicts: { claim: EvidenceClaim; status: string }[] = [],
) {
  const rows = evaluateFieldCoverage({ ...base, ...input }, evidence, conflicts);
  return Object.fromEntries(rows.map((row) => [row.field, row.state]));
}

describe("field coverage", () => {
  it("marks a value confirmed only when an accepted claim of the right kind exists", () => {
    const states = stateOf({}, [
      { claim: "provider_identity", status: "accepted" },
      { claim: "financial_instrument", status: "accepted" },
      { claim: "application_url", status: "accepted" },
    ]);
    expect(states.provider).toBe("confirmed");
    expect(states.instrument).toBe("confirmed");
    expect(states.application).toBe("confirmed");
  });

  it("does not treat a classified value as confirmed", () => {
    const states = stateOf({}, [{ claim: "provider_identity", status: "accepted" }]);
    expect(states.instrument).toBe("not_confirmed");
    expect(states.application).toBe("not_confirmed");
  });

  it("reports a field the source does not state as not provided", () => {
    const states = stateOf({
      providerName: null,
      financialInstrument: null,
      applicationUrl: null,
    });
    expect(states.provider).toBe("not_provided");
    expect(states.instrument).toBe("not_provided");
    expect(states.funding).toBe("not_provided");
    expect(states.application).toBe("not_provided");
    expect(states.application_method).toBe("not_provided");
  });

  it("treats continuous applications as not applicable rather than missing", () => {
    const states = stateOf({ rollingDeadline: true });
    expect(states.dates).toBe("not_applicable");
  });

  it("lets an open conflict override an accepted claim", () => {
    const states = stateOf(
      { fundingMinMinor: 5_000_000, currencyCode: "NGN" },
      [
        { claim: "award_amount", status: "accepted" },
        { claim: "provider_identity", status: "accepted" },
      ],
      [{ claim: "provider_identity", status: "open" }],
    );
    expect(states.provider).toBe("conflicting");
    expect(states.funding).toBe("confirmed");
  });
});

describe("evidence freshness", () => {
  const now = new Date("2026-12-03T00:00:00Z");

  it("treats a missing retrieval as unverified, not stale", () => {
    const result = classifyFreshness(null, 60, now);
    expect(result.state).toBe("unverified");
    expect(result.ageDays).toBeNull();
  });

  it("reports a claim inside its window as current", () => {
    const result = classifyFreshness(new Date("2026-11-20T00:00:00Z"), 60, now);
    expect(result.state).toBe("current");
    expect(result.ageDays).toBe(13);
  });

  it("reports an overdue claim as due and does not change anything", () => {
    const result = classifyFreshness(new Date("2026-11-01T00:00:00Z"), 30, now);
    expect(result.state).toBe("due");
    expect(result.detail).toContain("nothing has been changed automatically");
  });

  it("reports a claim far past its window as stale", () => {
    const result = classifyFreshness(new Date("2025-01-01T00:00:00Z"), 30, now);
    expect(result.state).toBe("stale");
  });

  it("uses a shorter window for deadlines than for amounts", () => {
    expect(policyDaysFor("deadline")).toBeLessThan(policyDaysFor("award_amount"));
    expect(DEFAULT_FRESHNESS_POLICY.deadlineDays).toBe(30);
  });
});
