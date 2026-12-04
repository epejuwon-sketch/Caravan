import type { SourceReliabilityGrade } from "@/modules/database/schema";

/**
 * Source reliability.
 *
 * This is a documented heuristic, not a measurement. It answers one question:
 * how much should a reviewer trust this publisher's statements? It is
 * deliberately separate from operational health (is the site reachable today?)
 * and from `sourceReliability` (was this evidence primary or third-party?).
 *
 * The grade is never `high` on the strength of a domain suffix or an
 * institution's name. High requires a primary source on an official domain, a
 * named publisher, a working retrieval history and few corrections.
 */
export interface ReliabilitySignals {
  /** The publisher's own site, not an aggregator or a repost. */
  readonly officialDomain: boolean;
  /** The publishing institution is named and identifiable. */
  readonly publisherIdentified: boolean;
  /** The claim can be read on the publisher's own page. */
  readonly primarySourceAvailable: boolean;
  /** Successful retrievals / attempts, 0 to 1. Unknown history is 0. */
  readonly retrievalSuccessRate: number;
  /** Share of required fields the source actually states, 0 to 1. */
  readonly evidenceCompleteness: number;
  /** Corrections to material facts observed in the review window. */
  readonly materialCorrections: number;
  /** Links that 404 or redirect to unrelated pages. */
  readonly brokenLinks: number;
  /** The source states who publishes it and how it may be reused. */
  readonly attributionClear: boolean;
}

export interface ReliabilityAssessment {
  readonly grade: SourceReliabilityGrade;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly limitations: readonly string[];
}

const WEIGHTS = {
  officialDomain: 25,
  publisherIdentified: 15,
  primarySourceAvailable: 20,
  retrievalSuccessRate: 20,
  evidenceCompleteness: 10,
  materialCorrections: 10,
  brokenLinks: 5,
  attributionClear: 5,
} as const;

export function assessReliability(signals: ReliabilitySignals): ReliabilityAssessment {
  const reasons: string[] = [];
  const limitations: string[] = [
    "The score is a documented heuristic over observed signals, not a measurement of truth.",
    "Signals come from CARAVAN's own review history and can lag the publisher's current practice.",
  ];

  const successRate = clamp01(signals.retrievalSuccessRate);
  const completeness = clamp01(signals.evidenceCompleteness);

  let score = 0;
  if (signals.officialDomain) {
    score += WEIGHTS.officialDomain;
    reasons.push("Evidence is published on the institution's own domain.");
  }
  if (signals.publisherIdentified) {
    score += WEIGHTS.publisherIdentified;
    reasons.push("The publishing institution is named.");
  }
  if (signals.primarySourceAvailable) {
    score += WEIGHTS.primarySourceAvailable;
    reasons.push("A primary page states the programme directly.");
  }
  score += WEIGHTS.retrievalSuccessRate * successRate;
  if (successRate > 0) {
    reasons.push(`Retrieval succeeded ${Math.round(successRate * 100)}% of attempts.`);
  }
  score += WEIGHTS.evidenceCompleteness * completeness;
  score += WEIGHTS.materialCorrections * (signals.materialCorrections === 0 ? 1 : 0);
  score += WEIGHTS.brokenLinks * (signals.brokenLinks === 0 ? 1 : 0);
  if (signals.attributionClear) {
    score += WEIGHTS.attributionClear;
    reasons.push("Ownership and reuse terms are stated.");
  }

  if (signals.materialCorrections > 0) {
    reasons.push(`${signals.materialCorrections} material correction(s) observed.`);
  }
  if (signals.brokenLinks > 0) {
    reasons.push(`${signals.brokenLinks} broken or redirected link(s) observed.`);
  }
  if (!signals.officialDomain) {
    limitations.push("The source is not the publisher's own domain.");
  }
  if (!signals.primarySourceAvailable) {
    limitations.push("No primary page has been captured for this source.");
  }

  const rounded = Math.round(score);
  const eligibleForHigh =
    signals.officialDomain &&
    signals.publisherIdentified &&
    signals.primarySourceAvailable &&
    successRate >= 0.9 &&
    signals.materialCorrections <= 1 &&
    signals.brokenLinks <= 1;

  let grade: SourceReliabilityGrade;
  if (rounded >= 80 && eligibleForHigh) grade = "high";
  else if (rounded >= 55) grade = "medium";
  else if (rounded >= 30) grade = "low";
  else grade = "unknown";

  return { grade, score: rounded, reasons, limitations };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
