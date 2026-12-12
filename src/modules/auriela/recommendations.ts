import type { ApplicantProfile } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { formatAmountRange, formatDate } from '@/lib/money';
import type { Actor } from '@/modules/identity/permissions';
import { AuthorisationError } from '@/modules/identity/permissions';
import {
  evaluateCandidates,
  type MatchFilters,
  type MatchOpportunity,
} from '@/modules/eligibility/recommend';
import { RULE_VERSION, type EvaluationOutcome } from '@/modules/eligibility/evaluate';
import { loadProfile } from '@/modules/profiles/service';
import { and, asc, eq } from 'drizzle-orm';
import { countries, opportunityCategories } from '@/server/db/schema';
import {
  AURIELA_LIMITS,
  type AnswerRecommendation,
  type RecommendationEligibility,
  type RecommendationStatus,
  type RetrievedRecord,
} from './contract';
import { retrieveOpportunities, retrieveRecordsByIds } from './retrieval';
import { deriveSearchIntent, type SearchIntent, type SectorOption } from './search-intent';

/** Where the candidate list came from. */
export type RecommendationBasis = 'eligibility' | 'catalogue';

/** What CARAVAN knows about the viewer's profile, in the only three states that matter. */
export type RecommendationProfileState = 'ready' | 'no_profile' | 'matching_disabled';

export type RecommendationOutcome = {
  intent: SearchIntent;
  profileState: RecommendationProfileState;
  basis: RecommendationBasis;
  strategy: 'eligibility' | 'catalogue' | 'clarification' | 'no_match';
  clarification: string | null;
  /** The filters that were actually applied, in plain language. */
  appliedFilters: string[];
  recommendations: AnswerRecommendation[];
  /** The same records the recommendations were built from, for prompting and citation. */
  records: RetrievedRecord[];
  matched: boolean;
};

const STATUS_BY_OUTCOME: Record<EvaluationOutcome, RecommendationStatus> = {
  meets: 'appears_eligible',
  conflicts: 'appears_ineligible',
  unknown: 'insufficient_information',
  needs_review: 'insufficient_information',
};

/** Ranking order for the engine's outcomes. A conflict never outranks a pass. */
const OUTCOME_ORDER: Record<EvaluationOutcome, number> = {
  meets: 0,
  unknown: 1,
  needs_review: 2,
  conflicts: 3,
};

const NO_OUTCOME = 4;
const MAX_REQUIREMENT_LABELS = 8;

export function toRecommendationEligibility(evaluation: {
  outcome: EvaluationOutcome;
  score: number | null;
  verdicts: { status: 'met' | 'not_met' | 'unknown' | 'needs_review'; label: string }[];
  suggestedProfileFields: string[];
  evaluatedAt: Date;
}): RecommendationEligibility {
  const labels = (status: 'met' | 'not_met' | 'unknown' | 'needs_review') =>
    evaluation.verdicts
      .filter((verdict) => verdict.status === status)
      .map((verdict) => verdict.label)
      .slice(0, MAX_REQUIREMENT_LABELS);

  return {
    status: STATUS_BY_OUTCOME[evaluation.outcome],
    outcome: evaluation.outcome,
    score: evaluation.score,
    satisfied: labels('met'),
    unmet: labels('not_met'),
    unknown: labels('unknown'),
    needsReview: labels('needs_review'),
    missingProfileFields: evaluation.suggestedProfileFields.slice(0, MAX_REQUIREMENT_LABELS),
    evaluatedAt: evaluation.evaluatedAt.toISOString(),
    ruleVersion: RULE_VERSION,
  };
}

/** One candidate, reduced to the fields the ranking reads. */
export type RankCandidate = {
  opportunityId: string;
  title: string;
  countryCode: string | null;
  countryName: string | null;
  fundingType: string;
  categorySlug: string | null;
  categoryName: string | null;
  closesAt: Date | null;
  amountLabel: string | null;
  hasProvider: boolean;
  hasSummary: boolean;
  eligibilityOutcome: EvaluationOutcome | null;
  eligibilityScore: number | null;
};

export type RankedCandidate = { opportunityId: string; reasons: string[] };

function completeness(candidate: RankCandidate): number {
  return (
    (candidate.amountLabel ? 1 : 0) +
    (candidate.closesAt ? 1 : 0) +
    (candidate.hasProvider ? 1 : 0) +
    (candidate.hasSummary ? 1 : 0)
  );
}

function eligibilityReason(outcome: EvaluationOutcome | null): string {
  switch (outcome) {
    case 'meets':
      return 'Appears eligible on the requirements CARAVAN could check.';
    case 'conflicts':
      return 'A stated mandatory requirement does not appear to be met.';
    case 'unknown':
      return 'Some requirements need information your profile does not have yet.';
    case 'needs_review':
      return 'Some requirements need a person to review them.';
    default:
      return 'CARAVAN has not assessed eligibility for this record.';
  }
}

/**
 * Orders candidates and explains each position. Pure and total: the same input
 * always produces the same order, because every comparison ends in the record's
 * own id. Nothing here reads a funding amount, so a large award cannot buy a
 * higher position.
 */
export function rankRecommendations(
  intent: SearchIntent,
  candidates: readonly RankCandidate[],
): RankedCandidate[] {
  const sectorMatches = (candidate: RankCandidate) =>
    candidate.categorySlug && intent.sectorSlugs.includes(candidate.categorySlug) ? 1 : 0;
  const countryMatches = (candidate: RankCandidate) =>
    candidate.countryCode && intent.countryCodes.includes(candidate.countryCode) ? 1 : 0;
  const typeMatches = (candidate: RankCandidate) =>
    (intent.fundingTypes as readonly string[]).includes(candidate.fundingType) ? 1 : 0;

  const sorted = [...candidates].sort(
    (a, b) =>
      (a.eligibilityOutcome ? OUTCOME_ORDER[a.eligibilityOutcome] : NO_OUTCOME) -
        (b.eligibilityOutcome ? OUTCOME_ORDER[b.eligibilityOutcome] : NO_OUTCOME) ||
      (b.eligibilityScore ?? -1) - (a.eligibilityScore ?? -1) ||
      sectorMatches(b) - sectorMatches(a) ||
      countryMatches(b) - countryMatches(a) ||
      typeMatches(b) - typeMatches(a) ||
      completeness(b) - completeness(a) ||
      (a.closesAt?.getTime() ?? Number.MAX_SAFE_INTEGER) -
        (b.closesAt?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
      a.title.localeCompare(b.title) ||
      a.opportunityId.localeCompare(b.opportunityId),
  );

  return sorted.map((candidate) => {
    const reasons: string[] = [eligibilityReason(candidate.eligibilityOutcome)];

    if (sectorMatches(candidate)) {
      reasons.push(`In ${candidate.categoryName ?? 'the sector you asked for'}.`);
    }
    if (countryMatches(candidate)) {
      reasons.push(`Open in ${candidate.countryName ?? 'the country you asked for'}.`);
    }
    if (typeMatches(candidate) && reasons.length < 4) {
      reasons.push('The funding type you asked for.');
    }
    if (candidate.closesAt) {
      const closes = formatDate(candidate.closesAt);
      if (closes) reasons.push(`Closes ${closes}.`);
    } else {
      reasons.push('The record states no closing date.');
    }

    return { opportunityId: candidate.opportunityId, reasons: reasons.slice(0, 4) };
  });
}

function toMatchFilters(intent: SearchIntent): MatchFilters {
  const currencyCode = intent.amountFloor?.currencyCode ?? intent.amountCeiling?.currencyCode;
  return {
    fundingTypes: intent.fundingTypes,
    countryCodes: intent.countryCodes,
    closesWithinDays: intent.closesWithinDays,
    ...(currencyCode
      ? {
          currencyCode,
          ...(intent.amountFloor ? { amountMin: intent.amountFloor.amount } : {}),
          ...(intent.amountCeiling ? { amountMax: intent.amountCeiling.amount } : {}),
        }
      : {}),
  };
}

function describeFilters(intent: SearchIntent, countryNames: Map<string, string>): string[] {
  const filters: string[] = [];

  if (intent.fundingTypes.length > 0) {
    filters.push(`Funding type: ${intent.fundingTypes.join(', ')}`);
  }
  if (intent.countryCodes.length > 0) {
    filters.push(
      `Country: ${intent.countryCodes.map((code) => countryNames.get(code) ?? code).join(', ')}`,
    );
  }
  if (intent.applicantTypes.length > 0) {
    filters.push(`Applicant type: ${intent.applicantTypes.join(', ')}`);
  }
  if (intent.sectorSlugs.length > 0) {
    filters.push(`Sector preference: ${intent.sectorSlugs.join(', ')}`);
  }
  if (intent.closesWithinDays !== null) {
    filters.push(`Closing within ${intent.closesWithinDays} days`);
  }
  if (intent.amountFloor) {
    filters.push(
      `Award of at least ${intent.amountFloor.currencyCode} ${intent.amountFloor.amount}`,
    );
  }
  if (intent.amountCeiling) {
    filters.push(
      `Award of at most ${intent.amountCeiling.currencyCode} ${intent.amountCeiling.amount}`,
    );
  }
  if (intent.terms.length > 0) {
    filters.push(`Keywords: ${intent.terms.join(', ')}`);
  }

  return filters;
}

function amountLabelFor(opportunity: MatchOpportunity | null, record: RetrievedRecord | null) {
  if (record) return record.amountLabel;
  if (!opportunity) return null;
  return formatAmountRange({
    amountMin: opportunity.amountMin,
    amountMax: opportunity.amountMax,
    amountFixed: opportunity.amountFixed,
    currencyCode: opportunity.currencyCode,
    isEstimate: opportunity.amountIsEstimate,
  });
}

function toAnswerRecommendation(
  record: RetrievedRecord,
  ranked: RankedCandidate,
  eligibility: RecommendationEligibility | null,
): AnswerRecommendation {
  return {
    opportunityId: record.opportunityId,
    slug: record.slug,
    title: record.title,
    providerName: record.providerName,
    countryName: record.countryName,
    fundingType: record.fundingType,
    amountLabel: record.amountLabel,
    closesAt: record.closesAt,
    deadlineTimezone: record.deadlineTimezone,
    officialUrl: record.officialUrl,
    sourceName: record.sourceName,
    sourceUrl: record.sourceUrl,
    lastVerifiedAt: record.lastVerifiedAt,
    verificationStatus: record.verificationStatus,
    eligibility,
    reasons: ranked.reasons,
  };
}

/**
 * Turns a question into ranked, source-grounded recommendations.
 *
 * The catalogue and the eligibility engine are reused as they are: this function
 * decides which of them to ask, how to order what comes back, and how to explain
 * it. It never decides eligibility itself, never widens the visibility rule and
 * never invents a record.
 */
export async function recommendOpportunities(
  db: AppDatabase,
  input: {
    actor: Actor;
    question: string;
    organisationId?: string | null;
    now?: Date;
    limit?: number;
  },
): Promise<RecommendationOutcome> {
  const now = input.now ?? new Date();
  const limit = Math.min(input.limit ?? AURIELA_LIMITS.retrievedRecords, 10);

  const [countryRows, categoryRows] = await Promise.all([
    db.select({ code: countries.code, name: countries.name }).from(countries),
    // Every active category, including subcategories, so "agritech" can name the
    // sector a record is filed under.
    db
      .select({ slug: opportunityCategories.slug, name: opportunityCategories.name })
      .from(opportunityCategories)
      .where(and(eq(opportunityCategories.isActive, true)))
      .orderBy(asc(opportunityCategories.sortOrder), asc(opportunityCategories.name)),
  ]);

  const countryNames = new Map(countryRows.map((country) => [country.code, country.name]));
  const sectors: SectorOption[] = categoryRows.map((category) => ({
    slug: category.slug,
    name: category.name,
  }));

  const intent = deriveSearchIntent(input.question, countryRows, sectors);

  if (intent.clarification) {
    return {
      intent,
      profileState: 'no_profile',
      basis: 'catalogue',
      strategy: 'clarification',
      clarification: intent.clarification,
      appliedFilters: [],
      recommendations: [],
      records: [],
      matched: false,
    };
  }

  const appliedFilters = describeFilters(intent, countryNames);

  let profile: ApplicantProfile | null = null;
  let profileState: RecommendationProfileState = 'no_profile';
  try {
    profile = await loadProfile(db, input.actor, input.organisationId ?? null);
    if (profile) profileState = profile.matchingEnabled ? 'ready' : 'matching_disabled';
  } catch (error) {
    // A profile the viewer may not read is not a profile they have. Treating the
    // refusal as "no profile" keeps another organisation's data out of the answer.
    if (!(error instanceof AuthorisationError)) throw error;
  }

  let candidates: RankCandidate[] = [];
  let eligibilityById = new Map<string, RecommendationEligibility>();
  let basis: RecommendationBasis = 'catalogue';

  if (profile && profileState === 'ready') {
    basis = 'eligibility';
    const results = await evaluateCandidates(db, profile, {
      now,
      // Conflicts are shown, ranked last and labelled "appears ineligible", so a
      // user can see why a record they expected is not a fit.
      filters: { ...toMatchFilters(intent), includeConflicts: true },
    });

    // The engine recomputes every verdict from the current record and profile, so
    // what is shown here is always the current assessment, not a stored one.
    eligibilityById = new Map(
      results.map((result) => [
        result.opportunity.id,
        toRecommendationEligibility(result.evaluation),
      ]),
    );

    candidates = results.map((result) => ({
      opportunityId: result.opportunity.id,
      title: result.opportunity.title,
      countryCode: result.opportunity.countryCode,
      countryName: result.opportunity.countryName,
      fundingType: result.opportunity.fundingType,
      categorySlug: result.opportunity.categorySlug,
      categoryName: result.opportunity.categoryName,
      closesAt: result.opportunity.closesAt,
      amountLabel: amountLabelFor(result.opportunity, null),
      hasProvider: Boolean(result.opportunity.providerName),
      hasSummary: Boolean(result.opportunity.summary),
      eligibilityOutcome: result.evaluation.outcome,
      eligibilityScore: result.evaluation.score,
    }));
  } else {
    // The catalogue path reuses the same retrieval the assistant always used, so
    // its OR-joined terms, filters-only fallback and visibility rule are shared
    // rather than re-implemented.
    const retrieval = await retrieveOpportunities(db, input.question, {
      now,
      limit: Math.min(limit * 2, 12),
      intent,
    });

    candidates = retrieval.records.map((record) => ({
      opportunityId: record.opportunityId,
      title: record.title,
      countryCode: record.countryCode,
      countryName: record.countryName,
      fundingType: record.fundingType,
      categorySlug: record.categorySlug,
      categoryName: record.categoryName,
      closesAt: record.closesAt ? new Date(record.closesAt) : null,
      amountLabel: record.amountLabel,
      hasProvider: Boolean(record.providerName),
      hasSummary: Boolean(record.summary),
      eligibilityOutcome: null,
      eligibilityScore: null,
    }));
  }

  const ranked = rankRecommendations(intent, candidates).slice(0, limit);
  const records = await retrieveRecordsByIds(
    db,
    ranked.map((entry) => entry.opportunityId),
    { now },
  );
  const recordById = new Map(records.map((record) => [record.opportunityId, record]));

  const recommendations = ranked.flatMap((entry) => {
    const record = recordById.get(entry.opportunityId);
    if (!record) return [];
    return [
      toAnswerRecommendation(record, entry, eligibilityById.get(entry.opportunityId) ?? null),
    ];
  });

  return {
    intent,
    profileState,
    basis,
    strategy: recommendations.length > 0 ? basis : 'no_match',
    clarification: null,
    appliedFilters,
    recommendations,
    records,
    matched: recommendations.length > 0,
  };
}
