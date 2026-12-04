/**
 * Evidence freshness.
 *
 * Freshness is not verification. A record verified in March against a page
 * that has not been retrieved since is a verified record with stale evidence.
 * This module measures that age; it never changes a record, never expires a
 * programme and never extends a deadline.
 *
 * Policy rationale: there is no universal expiry period for a funding
 * programme, so each claim type gets a review window instead of an expiry date.
 * A window that lapses raises a recheck task for a human; it does not alter the
 * record. The windows are deliberately generous and configurable, because a
 * wrong automatic expiry is worse than a late review.
 */

import type { EvidenceClaim } from "@/modules/database/schema";

export interface FreshnessPolicy {
  /** Days after which a claim is due for a recheck. */
  readonly programmeStatusDays: number;
  readonly amountDays: number;
  readonly deadlineDays: number;
  readonly eligibilityDays: number;
  readonly identityDays: number;
}

export const DEFAULT_FRESHNESS_POLICY: FreshnessPolicy = {
  programmeStatusDays: 60,
  amountDays: 180,
  deadlineDays: 30,
  eligibilityDays: 180,
  identityDays: 365,
};

export type FreshnessState = "current" | "due" | "stale" | "unverified";

export interface FreshnessResult {
  readonly state: FreshnessState;
  readonly ageDays: number | null;
  readonly windowDays: number;
  readonly detail: string;
}

export function policyDaysFor(
  claim: EvidenceClaim,
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): number {
  switch (claim) {
    case "availability":
    case "programme_status":
      return policy.programmeStatusDays;
    case "award_amount":
      return policy.amountDays;
    case "deadline":
    case "opening_date":
      return policy.deadlineDays;
    case "eligible_countries":
    case "geographic_scope":
    case "applicant_category":
    case "business_registration":
      return policy.eligibilityDays;
    default:
      return policy.identityDays;
  }
}

export function classifyFreshness(
  capturedAt: Date | null,
  windowDays: number,
  now: Date = new Date(),
): FreshnessResult {
  if (!capturedAt) {
    return {
      state: "unverified",
      ageDays: null,
      windowDays,
      detail: "No retrieval has been recorded for this claim.",
    };
  }
  const ageDays = Math.floor((now.getTime() - capturedAt.getTime()) / 86_400_000);
  if (ageDays < 0) {
    return {
      state: "current",
      ageDays: 0,
      windowDays,
      detail: "The retrieval time is in the future; treated as current.",
    };
  }
  if (ageDays <= windowDays) {
    return {
      state: "current",
      ageDays,
      windowDays,
      detail: `Retrieved ${ageDays} day${ageDays === 1 ? "" : "s"} ago, within the ${windowDays}-day window.`,
    };
  }
  const overdueBy = ageDays - windowDays;
  return {
    state: overdueBy > windowDays ? "stale" : "due",
    ageDays,
    windowDays,
    detail: `Retrieved ${ageDays} days ago, ${overdueBy} day${overdueBy === 1 ? "" : "s"} past the ${windowDays}-day window. A recheck is due; nothing has been changed automatically.`,
  };
}

export interface EvidenceAgeRow {
  readonly claim: EvidenceClaim;
  readonly capturedAt: Date | null;
  readonly result: FreshnessResult;
}

export function summariseEvidenceAge(
  evidence: readonly { readonly claim: EvidenceClaim; readonly capturedAt: Date }[],
  now: Date = new Date(),
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): EvidenceAgeRow[] {
  return evidence.map((row) => {
    const windowDays = policyDaysFor(row.claim, policy);
    return {
      claim: row.claim,
      capturedAt: row.capturedAt,
      result: classifyFreshness(row.capturedAt, windowDays, now),
    };
  });
}
