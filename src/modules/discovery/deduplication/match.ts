import { normaliseProviderName, normaliseTitle } from "../normalisation/text";
import { similarityBasisPoints } from "./similarity";

/**
 * Layered duplicate assessment.
 *
 * The matcher reports what it found; it never merges, rewrites or removes a
 * record. An uncertain result stays uncertain (`pending_review`) until a human
 * resolves it, and an exact match is still only a claim about identity, not an
 * instruction to overwrite.
 */

export const THRESHOLDS = {
  strongTitle: 860,
  strongProvider: 700,
  possibleTitle: 700,
  relatedProvider: 850,
} as const;

export type MatchOutcome =
  "exact_duplicate" | "strong_duplicate" | "possible_duplicate" | "related" | "no_match";

export type MatchMethod =
  "canonical_url" | "provider_and_title" | "title_similarity" | "application_url";

export interface CandidateIdentity {
  readonly canonicalUrl: string;
  readonly title: string | null;
  readonly providerName: string | null;
  readonly applicationUrl: string | null;
}

export interface ExistingOpportunityIdentity {
  readonly id: string;
  readonly canonicalUrls: readonly string[];
  readonly title: string;
  readonly providerName: string;
  readonly applicationUrl: string | null;
}

export interface MatchResult {
  readonly outcome: MatchOutcome;
  readonly method: MatchMethod | null;
  readonly scoreBasisPoints: number;
  readonly matchedOpportunityId: string | null;
  readonly evidence: Readonly<Record<string, unknown>>;
}

const NO_MATCH: MatchResult = {
  outcome: "no_match",
  method: null,
  scoreBasisPoints: 0,
  matchedOpportunityId: null,
  evidence: {},
};

export function assessDuplicate(
  candidate: CandidateIdentity,
  existing: readonly ExistingOpportunityIdentity[],
): MatchResult {
  let best: MatchResult = NO_MATCH;

  for (const record of existing) {
    const canonicalHit = record.canonicalUrls.some(
      (url) => url.toLowerCase() === candidate.canonicalUrl.toLowerCase(),
    );
    if (canonicalHit) {
      return {
        outcome: "exact_duplicate",
        method: "canonical_url",
        scoreBasisPoints: 1000,
        matchedOpportunityId: record.id,
        evidence: { canonicalUrl: candidate.canonicalUrl },
      };
    }

    const title = candidate.title;
    if (!title) continue;

    const titleScore = similarityBasisPoints(title, record.title);
    const providerScore = candidate.providerName
      ? similarityBasisPoints(candidate.providerName, record.providerName)
      : 0;
    const exactTitle = normaliseTitle(title) === normaliseTitle(record.title);
    const exactProvider =
      candidate.providerName !== null &&
      normaliseProviderName(candidate.providerName) ===
        normaliseProviderName(record.providerName);

    if (exactTitle && exactProvider) {
      return {
        outcome: "exact_duplicate",
        method: "provider_and_title",
        scoreBasisPoints: 1000,
        matchedOpportunityId: record.id,
        evidence: { titleScore, providerScore },
      };
    }

    if (
      candidate.applicationUrl &&
      record.applicationUrl &&
      candidate.applicationUrl.toLowerCase() === record.applicationUrl.toLowerCase()
    ) {
      return {
        outcome: "strong_duplicate",
        method: "application_url",
        scoreBasisPoints: Math.max(titleScore, 900),
        matchedOpportunityId: record.id,
        evidence: { applicationUrl: candidate.applicationUrl, titleScore },
      };
    }

    if (
      titleScore >= THRESHOLDS.strongTitle &&
      providerScore >= THRESHOLDS.strongProvider
    ) {
      return {
        outcome: "strong_duplicate",
        method: "title_similarity",
        scoreBasisPoints: titleScore,
        matchedOpportunityId: record.id,
        evidence: { titleScore, providerScore },
      };
    }

    if (titleScore >= THRESHOLDS.possibleTitle && titleScore > best.scoreBasisPoints) {
      best = {
        outcome: "possible_duplicate",
        method: "title_similarity",
        scoreBasisPoints: titleScore,
        matchedOpportunityId: record.id,
        evidence: { titleScore, providerScore },
      };
      continue;
    }

    if (providerScore >= THRESHOLDS.relatedProvider && best.outcome === "no_match") {
      best = {
        outcome: "related",
        method: "title_similarity",
        scoreBasisPoints: providerScore,
        matchedOpportunityId: record.id,
        evidence: { titleScore, providerScore, relatedBy: "provider" },
      };
    }
  }

  return best;
}
