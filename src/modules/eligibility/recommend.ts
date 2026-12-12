import { and, asc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  eligibilityEvaluations,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
  type ApplicantProfile,
} from '@/server/db/schema';
import type { ApplicantType, FundingType, VerificationStatus } from '@/server/db/schema/enums';
import { effectiveAmount, publicVisibilityConditions } from '@/modules/opportunities/repository';
import {
  evaluateOpportunity,
  isExpired,
  RULE_VERSION,
  type EvaluationRequirement,
  type OpportunityEvaluation,
} from './evaluate';

export type MatchOpportunity = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  fundingType: FundingType;
  providerName: string | null;
  countryName: string | null;
  countryCode: string | null;
  categorySlug: string | null;
  categoryName: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  verificationStatus: VerificationStatus;
  lastVerifiedAt: Date | null;
  officialUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
};

export type MatchResult = {
  opportunity: MatchOpportunity;
  evaluation: OpportunityEvaluation;
  /** True when the deadline has passed; such records are never recommended. */
  expired: boolean;
  /** True when a saved evaluation exists for this profile and opportunity. */
  savedAt: Date | null;
};

export type MatchFilters = {
  fundingType?: FundingType;
  /** Several types at once, for "grants or loans" style questions. */
  fundingTypes?: FundingType[];
  countryCode?: string;
  /** Several countries at once; a record in any of them qualifies. */
  countryCodes?: string[];
  closesWithinDays?: number | null;
  includeConflicts?: boolean;
  /** Minimum stated award. Only applied with `currencyCode`, so currencies never mix. */
  amountMin?: string;
  amountMax?: string;
  currencyCode?: string;
};

/** How many visible records one evaluation pass will look at. */
export const MAX_CANDIDATES = 60;

const OUTCOME_ORDER: Record<OpportunityEvaluation['outcome'], number> = {
  meets: 0,
  unknown: 1,
  needs_review: 2,
  conflicts: 3,
};

const matchSelection = {
  id: opportunities.id,
  slug: opportunities.slug,
  title: opportunities.title,
  summary: opportunities.summary,
  fundingType: opportunities.fundingType,
  providerName: fundingProviders.name,
  countryName: countries.name,
  countryCode: opportunities.countryCode,
  categorySlug: opportunityCategories.slug,
  categoryName: opportunityCategories.name,
  currencyCode: opportunities.currencyCode,
  amountMin: opportunities.amountMin,
  amountMax: opportunities.amountMax,
  amountFixed: opportunities.amountFixed,
  amountIsEstimate: opportunities.amountIsEstimate,
  closesAt: opportunities.closesAt,
  deadlineTimezone: opportunities.deadlineTimezone,
  verificationStatus: opportunities.verificationStatus,
  lastVerifiedAt: opportunities.lastVerifiedAt,
  officialUrl: opportunities.officialUrl,
  sourceName: opportunitySources.name,
  sourceUrl: opportunitySources.url,
  applicantTypes: opportunities.applicantTypes,
  geographicScope: opportunities.geographicScope,
};

type CandidateRow = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  fundingType: FundingType;
  providerName: string | null;
  countryName: string | null;
  countryCode: string | null;
  categorySlug: string | null;
  categoryName: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  verificationStatus: VerificationStatus;
  lastVerifiedAt: Date | null;
  officialUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
  applicantTypes: readonly ApplicantType[];
  geographicScope: string;
};

function toMatchOpportunity(row: CandidateRow): MatchOpportunity {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    fundingType: row.fundingType,
    providerName: row.providerName,
    countryName: row.countryName,
    countryCode: row.countryCode,
    categorySlug: row.categorySlug,
    categoryName: row.categoryName,
    currencyCode: row.currencyCode,
    amountMin: row.amountMin,
    amountMax: row.amountMax,
    amountFixed: row.amountFixed,
    amountIsEstimate: row.amountIsEstimate,
    closesAt: row.closesAt,
    deadlineTimezone: row.deadlineTimezone,
    verificationStatus: row.verificationStatus,
    lastVerifiedAt: row.lastVerifiedAt,
    officialUrl: row.officialUrl,
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
  };
}

function buildConditions(filters: MatchFilters, now: Date): SQL[] {
  const conditions: SQL[] = [
    ...publicVisibilityConditions,
    or(isNull(opportunities.closesAt), sql`${opportunities.closesAt} > ${now}`) as SQL,
  ];

  const fundingTypes = filters.fundingTypes ?? (filters.fundingType ? [filters.fundingType] : []);
  if (fundingTypes.length > 0) {
    conditions.push(inArray(opportunities.fundingType, fundingTypes));
  }

  const countryCodes = filters.countryCodes ?? (filters.countryCode ? [filters.countryCode] : []);
  if (countryCodes.length > 0) {
    conditions.push(inArray(opportunities.countryCode, countryCodes));
  }

  // Amount bounds only compare like with like: a naira floor must not be applied
  // to a dollar award, and a record with no stated amount cannot satisfy either
  // bound, so unknown financial information is never treated as a match.
  if (filters.currencyCode && (filters.amountMin || filters.amountMax)) {
    conditions.push(eq(opportunities.currencyCode, filters.currencyCode));
    if (filters.amountMin) {
      conditions.push(gte(effectiveAmount, sql`${filters.amountMin}::numeric`));
    }
    if (filters.amountMax) {
      conditions.push(lte(effectiveAmount, sql`${filters.amountMax}::numeric`));
    }
  }
  if (filters.closesWithinDays && filters.closesWithinDays > 0) {
    const until = new Date(now.getTime() + filters.closesWithinDays * 24 * 60 * 60 * 1000);
    conditions.push(sql`${opportunities.closesAt} <= ${until}`);
  }

  return conditions;
}

async function loadRequirements(
  db: AppDatabase,
  opportunityIds: readonly string[],
): Promise<Map<string, EvaluationRequirement[]>> {
  const grouped = new Map<string, EvaluationRequirement[]>();
  if (opportunityIds.length === 0) return grouped;

  const rows = await db
    .select({
      id: eligibilityRequirements.id,
      opportunityId: eligibilityRequirements.opportunityId,
      kind: eligibilityRequirements.kind,
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
      isExclusion: eligibilityRequirements.isExclusion,
      structured: eligibilityRequirements.structured,
    })
    .from(eligibilityRequirements)
    .where(inArray(eligibilityRequirements.opportunityId, [...opportunityIds]))
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label));

  for (const row of rows) {
    const list = grouped.get(row.opportunityId) ?? [];
    list.push({
      id: row.id,
      kind: row.kind,
      label: row.label,
      description: row.description,
      isMandatory: row.isMandatory,
      isExclusion: row.isExclusion,
      structured: row.structured,
    });
    grouped.set(row.opportunityId, list);
  }

  return grouped;
}

async function savedEvaluationTimes(
  db: AppDatabase,
  profileId: string,
  opportunityIds: readonly string[],
): Promise<Map<string, Date>> {
  const saved = new Map<string, Date>();
  if (opportunityIds.length === 0) return saved;

  const rows = await db
    .select({
      opportunityId: eligibilityEvaluations.opportunityId,
      evaluatedAt: eligibilityEvaluations.evaluatedAt,
    })
    .from(eligibilityEvaluations)
    .where(
      and(
        eq(eligibilityEvaluations.profileId, profileId),
        inArray(eligibilityEvaluations.opportunityId, [...opportunityIds]),
      ),
    );

  for (const row of rows) saved.set(row.opportunityId, row.evaluatedAt);
  return saved;
}

async function persistEvaluation(
  db: AppDatabase,
  profileId: string,
  evaluation: OpportunityEvaluation,
): Promise<void> {
  const counts = evaluation.counts;
  await db
    .insert(eligibilityEvaluations)
    .values({
      profileId,
      opportunityId: evaluation.opportunityId,
      outcome: evaluation.outcome,
      score: evaluation.score,
      mandatoryMet: counts.mandatoryMet,
      mandatoryFailed: counts.mandatoryFailed,
      mandatoryUnknown: counts.mandatoryUnknown,
      mandatoryReview: counts.mandatoryReview,
      preferredMet: counts.preferredMet,
      preferredFailed: counts.preferredFailed,
      verdicts: evaluation.verdicts.map((verdict) => ({ ...verdict })),
      ruleVersion: RULE_VERSION,
      evaluatedAt: evaluation.evaluatedAt,
      updatedAt: evaluation.evaluatedAt,
    })
    .onConflictDoUpdate({
      target: [eligibilityEvaluations.profileId, eligibilityEvaluations.opportunityId],
      set: {
        outcome: evaluation.outcome,
        score: evaluation.score,
        mandatoryMet: counts.mandatoryMet,
        mandatoryFailed: counts.mandatoryFailed,
        mandatoryUnknown: counts.mandatoryUnknown,
        mandatoryReview: counts.mandatoryReview,
        preferredMet: counts.preferredMet,
        preferredFailed: counts.preferredFailed,
        verdicts: evaluation.verdicts.map((verdict) => ({ ...verdict })),
        ruleVersion: RULE_VERSION,
        evaluatedAt: evaluation.evaluatedAt,
        updatedAt: evaluation.evaluatedAt,
      },
    });
}

/**
 * Evaluates every visible opportunity against one profile and returns the
 * ranked results. Only published, verified, non-deleted and non-expired records
 * are considered — the same visibility predicate the public catalogue uses.
 */
export async function evaluateCandidates(
  db: AppDatabase,
  profile: ApplicantProfile,
  options: { now?: Date; filters?: MatchFilters; persist?: boolean } = {},
): Promise<MatchResult[]> {
  const now = options.now ?? new Date();
  const filters = options.filters ?? {};

  const rows = await db
    .select(matchSelection)
    .from(opportunities)
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .where(and(...buildConditions(filters, now)))
    .orderBy(sql`${opportunities.closesAt} asc nulls last`, asc(opportunities.id))
    .limit(MAX_CANDIDATES);

  const requirements = await loadRequirements(
    db,
    rows.map((row) => row.id),
  );
  const saved = await savedEvaluationTimes(
    db,
    profile.id,
    rows.map((row) => row.id),
  );

  const results: MatchResult[] = rows.map((row) => {
    const evaluation = evaluateOpportunity(
      {
        id: row.id,
        applicantTypes: row.applicantTypes,
        countryCode: row.countryCode,
        geographicScope: row.geographicScope,
        closesAt: row.closesAt,
      },
      requirements.get(row.id) ?? [],
      profile,
      { now },
    );

    return {
      opportunity: toMatchOpportunity(row),
      evaluation,
      expired: isExpired(row.closesAt, now),
      savedAt: saved.get(row.id) ?? null,
    };
  });

  if (options.persist === true) {
    for (const result of results) {
      if (!result.expired) await persistEvaluation(db, profile.id, result.evaluation);
    }
  }

  const filtered = filters.includeConflicts
    ? results
    : results.filter((result) => result.evaluation.outcome !== 'conflicts');

  return filtered.sort(
    (a, b) =>
      OUTCOME_ORDER[a.evaluation.outcome] - OUTCOME_ORDER[b.evaluation.outcome] ||
      (b.evaluation.score ?? -1) - (a.evaluation.score ?? -1) ||
      (a.opportunity.closesAt?.getTime() ?? Number.MAX_SAFE_INTEGER) -
        (b.opportunity.closesAt?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
      a.opportunity.title.localeCompare(b.opportunity.title),
  );
}

/** Evaluates one visible opportunity by slug; null when it is not publicly visible. */
export async function evaluateOpportunityBySlug(
  db: AppDatabase,
  profile: ApplicantProfile,
  slug: string,
  options: { now?: Date; persist?: boolean } = {},
): Promise<MatchResult | null> {
  const now = options.now ?? new Date();

  const [row] = await db
    .select(matchSelection)
    .from(opportunities)
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .where(and(eq(opportunities.slug, slug), ...publicVisibilityConditions))
    .limit(1);

  if (!row) return null;

  const requirements = await loadRequirements(db, [row.id]);
  const evaluation = evaluateOpportunity(
    {
      id: row.id,
      applicantTypes: row.applicantTypes,
      countryCode: row.countryCode,
      geographicScope: row.geographicScope,
      closesAt: row.closesAt,
    },
    requirements.get(row.id) ?? [],
    profile,
    { now },
  );

  const expired = isExpired(row.closesAt, now);

  if (options.persist === true && !expired) {
    await persistEvaluation(db, profile.id, evaluation);
  }

  const [stored] = await db
    .select({ evaluatedAt: eligibilityEvaluations.evaluatedAt })
    .from(eligibilityEvaluations)
    .where(
      and(
        eq(eligibilityEvaluations.profileId, profile.id),
        eq(eligibilityEvaluations.opportunityId, row.id),
      ),
    )
    .limit(1);

  return {
    opportunity: toMatchOpportunity(row),
    evaluation,
    expired,
    savedAt: stored?.evaluatedAt ?? null,
  };
}

/** Counts per outcome for the current profile, without loading every verdict. */
export async function summariseEvaluations(
  db: AppDatabase,
  profileId: string,
): Promise<Record<string, number>> {
  const rows = await db
    .select({ outcome: eligibilityEvaluations.outcome, total: sql<number>`count(*)::int` })
    .from(eligibilityEvaluations)
    .where(eq(eligibilityEvaluations.profileId, profileId))
    .groupBy(eligibilityEvaluations.outcome);

  const summary: Record<string, number> = {};
  for (const row of rows) summary[row.outcome] = Number(row.total);
  return summary;
}
