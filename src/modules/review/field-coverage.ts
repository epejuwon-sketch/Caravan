/**
 * Field-level coverage.
 *
 * Answers one question per field: does an accepted claim of the right kind
 * support the value that is stored on the record? A field the classifier set
 * without a citable claim is `not_confirmed`, never `confirmed`. A field the
 * source does not state is `not_provided`. A field with an open claim conflict
 * is `conflicting`.
 *
 * This is a report, not a decision. It never changes a record.
 */

import type { EvidenceClaim, OpportunityEvidence } from "@/modules/database/schema";

export type FieldState =
  "confirmed" | "not_confirmed" | "conflicting" | "not_applicable" | "not_provided";

export interface FieldCoverageInput {
  readonly providerName: string | null;
  readonly financialInstrument: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly currencyCode: string | null;
  readonly geographicScope: string;
  readonly geographicRestrictions: string | null;
  readonly rollingDeadline: boolean;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly applicationUrl: string | null;
  readonly applicationInstructions: string | null;
  readonly lastSourceCheckedAt: Date | null;
}

export interface FieldCoverageRow {
  readonly field: string;
  readonly label: string;
  readonly state: FieldState;
  readonly detail: string;
}

interface EvidenceLike {
  readonly claim: EvidenceClaim;
  readonly status: OpportunityEvidence["status"];
}

interface ConflictLike {
  readonly claim: EvidenceClaim;
  readonly status: string;
}

const LABELS: Record<string, string> = {
  provider: "Funding organisation",
  instrument: "Financial instrument",
  funding: "Funding amount",
  currency: "Currency",
  geography: "Geographic eligibility",
  dates: "Opening and closing dates",
  application: "Application destination",
  application_method: "Application method",
};

function accepted(evidence: readonly EvidenceLike[], claims: readonly EvidenceClaim[]) {
  return evidence.some((row) => row.status === "accepted" && claims.includes(row.claim));
}

function conflicted(
  conflicts: readonly ConflictLike[],
  claims: readonly EvidenceClaim[],
) {
  return conflicts.some((row) => row.status === "open" && claims.includes(row.claim));
}

export function evaluateFieldCoverage(
  input: FieldCoverageInput,
  evidence: readonly EvidenceLike[],
  conflicts: readonly ConflictLike[] = [],
): FieldCoverageRow[] {
  const rows: FieldCoverageRow[] = [];
  const push = (field: string, state: FieldState, detail: string) =>
    rows.push({ field, label: LABELS[field] ?? field, state, detail });

  if (conflicted(conflicts, ["provider_identity"])) {
    push("provider", "conflicting", "Two sources name different funders.");
  } else if (!input.providerName) {
    push("provider", "not_provided", "The source does not name a funder.");
  } else if (accepted(evidence, ["provider_identity"])) {
    push("provider", "confirmed", `Accepted claim names ${input.providerName}.`);
  } else {
    push(
      "provider",
      "not_confirmed",
      "A funder is recorded but no accepted claim supports the name.",
    );
  }

  if (conflicted(conflicts, ["financial_instrument"])) {
    push("instrument", "conflicting", "The sources disagree on the instrument.");
  } else if (!input.financialInstrument) {
    push("instrument", "not_provided", "The instrument has not been recorded.");
  } else if (accepted(evidence, ["financial_instrument"])) {
    push(
      "instrument",
      "confirmed",
      `Recorded as ${input.financialInstrument.replace(/_/g, " ")} with an accepted claim.`,
    );
  } else {
    push(
      "instrument",
      "not_confirmed",
      `Recorded as ${input.financialInstrument.replace(/_/g, " ")} by classification, without a field-level claim.`,
    );
  }

  const hasAmount =
    input.fundingMinMinor !== null ||
    input.fundingMaxMinor !== null ||
    input.fixedAwardMinor !== null;
  if (conflicted(conflicts, ["award_amount"])) {
    push("funding", "conflicting", "The sources state different amounts.");
  } else if (!hasAmount) {
    push("funding", "not_provided", "No amount is stored for this record.");
  } else if (accepted(evidence, ["award_amount"])) {
    push("funding", "confirmed", "An accepted claim supports the stored amount.");
  } else {
    push("funding", "not_confirmed", "An amount is stored without an accepted claim.");
  }

  if (!input.currencyCode) {
    push("currency", "not_provided", "No currency is stored.");
  } else if (accepted(evidence, ["award_amount"])) {
    push(
      "currency",
      "confirmed",
      `Stored as ${input.currencyCode} with an accepted claim.`,
    );
  } else {
    push("currency", "not_confirmed", `Stored as ${input.currencyCode} without a claim.`);
  }

  if (conflicted(conflicts, ["eligible_countries", "geographic_scope"])) {
    push("geography", "conflicting", "The sources disagree on eligibility geography.");
  } else if (accepted(evidence, ["eligible_countries", "geographic_scope"])) {
    push(
      "geography",
      "confirmed",
      input.geographicRestrictions
        ? `Scope ${input.geographicScope}: ${input.geographicRestrictions}`
        : `Scope ${input.geographicScope} with an accepted claim.`,
    );
  } else {
    push(
      "geography",
      "not_confirmed",
      `Scope ${input.geographicScope} is recorded without an accepted claim.`,
    );
  }

  if (input.rollingDeadline) {
    push("dates", "not_applicable", "The source states applications are continuous.");
  } else if (!input.opensAt && !input.closesAt) {
    push("dates", "not_provided", "No opening or closing date is stored.");
  } else if (accepted(evidence, ["deadline", "opening_date"])) {
    push("dates", "confirmed", "An accepted claim supports the stored dates.");
  } else {
    push("dates", "not_confirmed", "Dates are stored without an accepted claim.");
  }

  if (conflicted(conflicts, ["application_url"])) {
    push("application", "conflicting", "The sources point at different destinations.");
  } else if (!input.applicationUrl) {
    push("application", "not_provided", "No application destination is stored.");
  } else if (accepted(evidence, ["application_url"])) {
    push("application", "confirmed", "An accepted claim supports the destination.");
  } else {
    push(
      "application",
      "not_confirmed",
      "A destination is stored without an accepted claim.",
    );
  }

  if (!input.applicationInstructions) {
    push(
      "application_method",
      "not_provided",
      "The source does not describe how to apply.",
    );
  } else if (accepted(evidence, ["application_method"])) {
    push("application_method", "confirmed", "An accepted claim describes the method.");
  } else {
    push(
      "application_method",
      "not_confirmed",
      "A method is stored without an accepted claim.",
    );
  }

  return rows;
}
