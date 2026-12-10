import { and, asc, count, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  currencies,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
} from '@/server/db/schema';
import type {
  ApplicantType,
  FundingCertainty,
  FundingModel,
  FundingType,
  GeographicScope,
  VerificationStatus,
} from '@/server/db/schema/enums';

export type CatalogueFilters = {
  query?: string;
  fundingType?: FundingType;
  countryCode?: string;
  applicantType?: ApplicantType;
  limit?: number;
};

export type OpportunityListItem = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  fundingType: FundingType;
  categoryName: string | null;
  providerName: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  fundingCertainty: FundingCertainty;
  fundingModel: FundingModel | null;
  geographicScope: GeographicScope;
  countryName: string | null;
  closesAt: Date | null;
  verificationStatus: VerificationStatus;
  lastVerifiedAt: Date | null;
  applicantTypes: ApplicantType[];
};

export type OpportunityDetail = OpportunityListItem & {
  description: string | null;
  eligibilitySummary: string | null;
  opensAt: Date | null;
  officialUrl: string;
  publishedAt: Date | null;
  sourceName: string | null;
  sourceUrl: string | null;
  providerWebsiteUrl: string | null;
  deadlineTimezone: string | null;
  equityPercent: string | null;
  loanInterestRatePercent: string | null;
  loanRepaymentTerms: string | null;
  disbursementSchedule: string | null;
  programmeBudgetAmount: string | null;
  programmeBudgetCurrencyCode: string | null;
  awardsAvailable: number | null;
  fundingDurationMonths: number | null;
};

export type EligibilityRequirement = {
  id: string;
  kind: string;
  label: string;
  description: string | null;
  isMandatory: boolean;
  isExclusion: boolean;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const publishedConditions = [
  eq(opportunities.publicationStatus, 'published'),
  eq(opportunities.verificationStatus, 'verified'),
  isNull(opportunities.deletedAt),
];

/** Escapes LIKE wildcards so user input cannot broaden a search unexpectedly. */
export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (match) => `\\${match}`);
}

const listSelection = {
  id: opportunities.id,
  slug: opportunities.slug,
  title: opportunities.title,
  summary: opportunities.summary,
  fundingType: opportunities.fundingType,
  categoryName: opportunityCategories.name,
  providerName: fundingProviders.name,
  currencyCode: opportunities.currencyCode,
  amountMin: opportunities.amountMin,
  amountMax: opportunities.amountMax,
  amountFixed: opportunities.amountFixed,
  amountIsEstimate: opportunities.amountIsEstimate,
  fundingCertainty: opportunities.fundingCertainty,
  fundingModel: opportunities.fundingModel,
  geographicScope: opportunities.geographicScope,
  countryName: countries.name,
  closesAt: opportunities.closesAt,
  verificationStatus: opportunities.verificationStatus,
  lastVerifiedAt: opportunities.lastVerifiedAt,
  applicantTypes: opportunities.applicantTypes,
};

/**
 * Reads published, human-verified opportunities only. Draft, in-review and
 * unverified records are never returned by this function.
 */
export async function listPublishedOpportunities(
  db: AppDatabase,
  filters: CatalogueFilters = {},
): Promise<OpportunityListItem[]> {
  const conditions: SQL[] = [...publishedConditions];

  if (filters.query) {
    const pattern = `%${escapeLikePattern(filters.query)}%`;
    const search = or(ilike(opportunities.title, pattern), ilike(opportunities.summary, pattern));
    if (search) {
      conditions.push(search);
    }
  }

  if (filters.fundingType) {
    conditions.push(eq(opportunities.fundingType, filters.fundingType));
  }

  if (filters.countryCode) {
    conditions.push(eq(opportunities.countryCode, filters.countryCode));
  }

  if (filters.applicantType) {
    conditions.push(
      sql`${opportunities.applicantTypes} @> ARRAY[${filters.applicantType}]::applicant_type[]`,
    );
  }

  const limit = Math.min(Math.max(filters.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  return db
    .select(listSelection)
    .from(opportunities)
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .where(and(...conditions))
    .orderBy(sql`${opportunities.closesAt} asc nulls last`, asc(opportunities.title))
    .limit(limit);
}

export async function findPublishedOpportunityBySlug(
  db: AppDatabase,
  slug: string,
): Promise<OpportunityDetail | null> {
  const [row] = await db
    .select({
      ...listSelection,
      description: opportunities.description,
      eligibilitySummary: opportunities.eligibilitySummary,
      opensAt: opportunities.opensAt,
      deadlineTimezone: opportunities.deadlineTimezone,
      equityPercent: opportunities.equityPercent,
      loanInterestRatePercent: opportunities.loanInterestRatePercent,
      loanRepaymentTerms: opportunities.loanRepaymentTerms,
      disbursementSchedule: opportunities.disbursementSchedule,
      programmeBudgetAmount: opportunities.programmeBudgetAmount,
      programmeBudgetCurrencyCode: opportunities.programmeBudgetCurrencyCode,
      awardsAvailable: opportunities.awardsAvailable,
      fundingDurationMonths: opportunities.fundingDurationMonths,
      officialUrl: opportunities.officialUrl,
      publishedAt: opportunities.publishedAt,
      sourceName: opportunitySources.name,
      sourceUrl: opportunitySources.url,
      providerWebsiteUrl: fundingProviders.websiteUrl,
    })
    .from(opportunities)
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .where(and(eq(opportunities.slug, slug), ...publishedConditions))
    .limit(1);

  return row ?? null;
}

export async function listEligibilityRequirements(
  db: AppDatabase,
  opportunityId: string,
): Promise<EligibilityRequirement[]> {
  return db
    .select({
      id: eligibilityRequirements.id,
      kind: eligibilityRequirements.kind,
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
      isExclusion: eligibilityRequirements.isExclusion,
    })
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, opportunityId))
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label));
}

export async function listActiveCountries(
  db: AppDatabase,
): Promise<{ code: string; name: string }[]> {
  return db
    .select({ code: countries.code, name: countries.name })
    .from(countries)
    .where(eq(countries.isActive, true))
    .orderBy(asc(countries.name));
}

export async function listCurrencies(db: AppDatabase): Promise<{ code: string; name: string }[]> {
  return db
    .select({ code: currencies.code, name: currencies.name })
    .from(currencies)
    .orderBy(asc(currencies.code));
}

export async function countPublishedOpportunities(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(opportunities)
    .where(and(...publishedConditions));
  return Number(row?.value ?? 0);
}
