import {
  and,
  asc,
  count,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  currencies,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
  regions,
} from '@/server/db/schema';
import type {
  ApplicantType,
  FundingCertainty,
  FundingModel,
  FundingType,
  GeographicScope,
  VerificationStatus,
} from '@/server/db/schema/enums';
import { PAGE_SIZE, type CatalogueSearch } from '@/modules/discovery/search-params';
import { buildTsQuery, containsPattern, escapeLikePattern } from '@/lib/sql-text';

export { escapeLikePattern };

export type OpportunityListItem = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  fundingType: FundingType;
  categoryName: string | null;
  categorySlug: string | null;
  providerName: string | null;
  providerSlug: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  fundingCertainty: FundingCertainty;
  fundingModel: FundingModel | null;
  geographicScope: GeographicScope;
  countryName: string | null;
  countryCode: string | null;
  regionName: string | null;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  publishedAt: Date | null;
  verificationStatus: VerificationStatus;
  lastVerifiedAt: Date | null;
  applicantTypes: ApplicantType[];
};

export type OpportunityDetail = OpportunityListItem & {
  description: string | null;
  eligibilitySummary: string | null;
  opensAt: Date | null;
  officialUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
  providerWebsiteUrl: string | null;
  providerType: string | null;
  providerDescription: string | null;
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
  structured: Record<string, unknown> | null;
};

export type CatalogueResult = {
  items: OpportunityListItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type CatalogueFacets = {
  categories: { slug: string; name: string }[];
  countries: { code: string; name: string }[];
  providers: { slug: string; name: string }[];
  currencies: { code: string; name: string }[];
  regions: { code: string; name: string }[];
};

/**
 * The public visibility rule. Every catalogue read — including AURIELA's
 * retrieval — starts from this predicate, so there is exactly one definition of
 * "publicly visible" in the codebase.
 */
export const publicVisibilityConditions = [
  eq(opportunities.publicationStatus, 'published'),
  eq(opportunities.verificationStatus, 'verified'),
  isNull(opportunities.deletedAt),
];

const listSelection = {
  id: opportunities.id,
  slug: opportunities.slug,
  title: opportunities.title,
  summary: opportunities.summary,
  fundingType: opportunities.fundingType,
  categoryName: opportunityCategories.name,
  categorySlug: opportunityCategories.slug,
  providerName: fundingProviders.name,
  providerSlug: fundingProviders.slug,
  currencyCode: opportunities.currencyCode,
  amountMin: opportunities.amountMin,
  amountMax: opportunities.amountMax,
  amountFixed: opportunities.amountFixed,
  amountIsEstimate: opportunities.amountIsEstimate,
  fundingCertainty: opportunities.fundingCertainty,
  fundingModel: opportunities.fundingModel,
  geographicScope: opportunities.geographicScope,
  countryName: countries.name,
  countryCode: opportunities.countryCode,
  regionName: regions.name,
  closesAt: opportunities.closesAt,
  deadlineTimezone: opportunities.deadlineTimezone,
  publishedAt: opportunities.publishedAt,
  verificationStatus: opportunities.verificationStatus,
  lastVerifiedAt: opportunities.lastVerifiedAt,
  applicantTypes: opportunities.applicantTypes,
};

/**
 * The amount a record actually publishes: a fixed award, else the top of the
 * range, else the only stated figure. NULL means "not stated", which is never
 * treated as zero.
 */
export const effectiveAmount = sql`coalesce(${opportunities.amountFixed}, ${opportunities.amountMax}, ${opportunities.amountMin})`;

/**
 * Builds a typed array literal whose elements are bound parameters. Drizzle turns a
 * plain JS array into a parameter list, which cannot be cast, so the ARRAY[...]
 * constructor is written explicitly.
 */
function enumArrayLiteral(values: string[], cast: string): SQL {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::${sql.raw(cast)}`;
}

/** Resolves category slugs to ids, including every descendant of a selected parent. */
async function resolveCategoryIds(db: AppDatabase, slugs: string[]): Promise<string[]> {
  if (slugs.length === 0) return [];

  const tree = await db
    .select({
      id: opportunityCategories.id,
      slug: opportunityCategories.slug,
      parentId: opportunityCategories.parentId,
    })
    .from(opportunityCategories);

  const selected = new Set(tree.filter((row) => slugs.includes(row.slug)).map((row) => row.id));
  if (selected.size === 0) return [];

  let grew = true;
  while (grew) {
    grew = false;
    for (const row of tree) {
      if (row.parentId && selected.has(row.parentId) && !selected.has(row.id)) {
        selected.add(row.id);
        grew = true;
      }
    }
  }

  return [...selected];
}

type SearchReferences = { providerIds: string[]; categoryIds: string[] };

/**
 * Resolves a search term against provider and category names.
 *
 * These lookups run on the small reference tables, so the main query can match
 * them through `provider_id`/`category_id` indexes. Matching them with an ILIKE
 * join inside the main predicate would force a sequential scan of every
 * opportunity on every search.
 */
async function resolveSearchReferences(db: AppDatabase, query: string): Promise<SearchReferences> {
  const pattern = containsPattern(query);

  const [providers, categories] = await Promise.all([
    db
      .select({ id: fundingProviders.id })
      .from(fundingProviders)
      .where(ilike(fundingProviders.name, pattern))
      .limit(20),
    db
      .select({ id: opportunityCategories.id })
      .from(opportunityCategories)
      .where(ilike(opportunityCategories.name, pattern))
      .limit(20),
  ]);

  return {
    providerIds: providers.map((row) => row.id),
    categoryIds: categories.map((row) => row.id),
  };
}

/**
 * Text matches come from the weighted `search_vector` GIN index. Reference matches
 * arrive as id lists so the planner can combine them with a bitmap OR instead of
 * scanning the table.
 */
function searchConditions(tsQuery: string | null, refs: SearchReferences): SQL | undefined {
  return or(
    ...(tsQuery ? [sql`${opportunities.searchVector} @@ to_tsquery('english', ${tsQuery})`] : []),
    ...(refs.providerIds.length > 0 ? [inArray(opportunities.providerId, refs.providerIds)] : []),
    ...(refs.categoryIds.length > 0 ? [inArray(opportunities.categoryId, refs.categoryIds)] : []),
  );
}

/**
 * Ranking blends PostgreSQL's cover-density rank with explicit boosts for a
 * title, provider or category match, so an exact provider hit is not buried by a
 * long description that merely mentions the word.
 */
function relevanceExpression(query: string, tsQuery: string | null): SQL<number> {
  const pattern = containsPattern(query);
  return sql<number>`(
    ${
      tsQuery
        ? sql`ts_rank_cd(${opportunities.searchVector}, to_tsquery('english', ${tsQuery})) * 4`
        : sql`0`
    }
    + case when ${opportunities.title} ilike ${pattern} then 1.5 else 0 end
    + case when ${fundingProviders.name} ilike ${pattern} then 0.8 else 0 end
    + case when ${opportunityCategories.name} ilike ${pattern} then 0.5 else 0 end
  )`;
}

function buildFilters(
  search: CatalogueSearch,
  categoryIds: string[],
  refs: SearchReferences,
  now: Date,
): SQL[] {
  const conditions: SQL[] = [...publicVisibilityConditions];

  if (search.query) {
    // A term with nothing searchable in it ("%%%") must match nothing rather
    // than quietly returning the whole catalogue.
    conditions.push(searchConditions(buildTsQuery(search.query), refs) ?? sql`false`);
  }

  if (search.fundingTypes.length > 0) {
    conditions.push(inArray(opportunities.fundingType, search.fundingTypes));
  }

  if (categoryIds.length > 0) {
    conditions.push(inArray(opportunities.categoryId, categoryIds));
  }

  if (search.countryCodes.length > 0) {
    conditions.push(inArray(opportunities.countryCode, search.countryCodes));
  }

  if (search.regionCode) {
    conditions.push(eq(opportunities.regionCode, search.regionCode));
  }

  if (search.applicantTypes.length > 0) {
    // Overlap: a record matches when it lists any of the selected applicant types.
    conditions.push(
      sql`${opportunities.applicantTypes} && ${enumArrayLiteral(search.applicantTypes, 'applicant_type[]')}`,
    );
  }

  if (search.fundingModel) {
    conditions.push(eq(opportunities.fundingModel, search.fundingModel));
  }

  if (search.providerSlug) {
    conditions.push(eq(fundingProviders.slug, search.providerSlug));
  }

  if (search.currencyCode) {
    conditions.push(eq(opportunities.currencyCode, search.currencyCode));
  }

  // A record without a stated amount cannot satisfy an amount filter: unknown
  // financial information is never treated as a match.
  if (search.amountMin) {
    conditions.push(gte(effectiveAmount, sql`${search.amountMin}::numeric`));
  }
  if (search.amountMax) {
    conditions.push(lte(effectiveAmount, sql`${search.amountMax}::numeric`));
  }

  if (search.closesFrom) {
    conditions.push(gte(opportunities.closesAt, sql`${search.closesFrom}::date`));
  }
  if (search.closesTo) {
    conditions.push(
      lte(opportunities.closesAt, sql`(${search.closesTo}::date + interval '1 day')`),
    );
  }

  if (search.status) {
    const closingSoon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    if (search.status === 'rolling') {
      conditions.push(isNull(opportunities.closesAt));
    }
    if (search.status === 'open') {
      const open = or(isNull(opportunities.closesAt), sql`${opportunities.closesAt} > ${now}`);
      if (open) conditions.push(open);
    }
    if (search.status === 'closing_soon') {
      conditions.push(
        and(
          sql`${opportunities.closesAt} >= ${now}`,
          sql`${opportunities.closesAt} <= ${closingSoon}`,
        ) as SQL,
      );
    }
    if (search.status === 'closed') {
      conditions.push(sql`${opportunities.closesAt} <= ${now}`);
    }
  }

  return conditions;
}

function buildOrdering(search: CatalogueSearch, tsQuery: string | null): SQL[] {
  const tieBreak = asc(opportunities.id);
  const publishedNewest = sql`${opportunities.publishedAt} desc nulls last`;

  switch (search.sort) {
    case 'relevance':
      if (search.query) {
        return [sql`${relevanceExpression(search.query, tsQuery)} desc`, publishedNewest, tieBreak];
      }
      return [sql`${opportunities.closesAt} asc nulls last`, tieBreak];
    case 'newest':
      return [publishedNewest, tieBreak];
    case 'oldest':
      return [sql`${opportunities.publishedAt} asc nulls last`, tieBreak];
    case 'award_desc':
      return [sql`${effectiveAmount} desc nulls last`, publishedNewest, tieBreak];
    case 'award_asc':
      return [sql`${effectiveAmount} asc nulls last`, publishedNewest, tieBreak];
    case 'deadline':
    default:
      return [sql`${opportunities.closesAt} asc nulls last`, publishedNewest, tieBreak];
  }
}

/**
 * The public search. Returns only published, human-verified, non-deleted records,
 * with the total count for the same filters so the UI never invents a number.
 */
export async function searchPublishedOpportunities(
  db: AppDatabase,
  search: CatalogueSearch,
  options: { now?: Date; pageSize?: number } = {},
): Promise<CatalogueResult> {
  const now = options.now ?? new Date();
  const pageSize = Math.min(Math.max(options.pageSize ?? PAGE_SIZE, 1), PAGE_SIZE);
  const page = Math.max(search.page, 1);
  const categoryIds = await resolveCategoryIds(db, search.categorySlugs);
  const refs = search.query
    ? await resolveSearchReferences(db, search.query)
    : { providerIds: [], categoryIds: [] };
  const conditions = buildFilters(search, categoryIds, refs, now);
  const tsQuery = search.query ? buildTsQuery(search.query) : null;

  const [rows, totals] = await Promise.all([
    db
      .select(listSelection)
      .from(opportunities)
      .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
      .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
      .leftJoin(countries, eq(opportunities.countryCode, countries.code))
      .leftJoin(regions, eq(opportunities.regionCode, regions.code))
      .where(and(...conditions))
      .orderBy(...buildOrdering(search, tsQuery))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ value: count() })
      .from(opportunities)
      .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
      .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
      .where(and(...conditions)),
  ]);

  return {
    items: rows,
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
  };
}

/**
 * Single-page read for callers that only need a list. Delegates to the search so
 * the visibility rule and filter semantics live in exactly one place.
 */
export async function listPublishedOpportunities(
  db: AppDatabase,
  filters: {
    query?: string;
    fundingType?: FundingType;
    countryCode?: string;
    applicantType?: ApplicantType;
    limit?: number;
  } = {},
): Promise<OpportunityListItem[]> {
  const result = await searchPublishedOpportunities(
    db,
    {
      ...(filters.query ? { query: filters.query } : {}),
      fundingTypes: filters.fundingType ? [filters.fundingType] : [],
      categorySlugs: [],
      countryCodes: filters.countryCode ? [filters.countryCode] : [],
      applicantTypes: filters.applicantType ? [filters.applicantType] : [],
      sort: filters.query ? 'relevance' : 'deadline',
      page: 1,
    },
    { pageSize: filters.limit ?? PAGE_SIZE },
  );
  return result.items;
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
      equityPercent: opportunities.equityPercent,
      loanInterestRatePercent: opportunities.loanInterestRatePercent,
      loanRepaymentTerms: opportunities.loanRepaymentTerms,
      disbursementSchedule: opportunities.disbursementSchedule,
      programmeBudgetAmount: opportunities.programmeBudgetAmount,
      programmeBudgetCurrencyCode: opportunities.programmeBudgetCurrencyCode,
      awardsAvailable: opportunities.awardsAvailable,
      fundingDurationMonths: opportunities.fundingDurationMonths,
      officialUrl: opportunities.officialUrl,
      sourceName: opportunitySources.name,
      sourceUrl: opportunitySources.url,
      providerWebsiteUrl: fundingProviders.websiteUrl,
      providerType: fundingProviders.type,
      providerDescription: fundingProviders.description,
    })
    .from(opportunities)
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .leftJoin(regions, eq(opportunities.regionCode, regions.code))
    .where(and(eq(opportunities.slug, slug), ...publicVisibilityConditions))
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
      structured: eligibilityRequirements.structured,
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

/**
 * Filter options derived from records that are actually visible. Offering a
 * filter with no published matches would be a decorative control, so the lists
 * come from the catalogue itself.
 */
export async function listCatalogueFacets(db: AppDatabase): Promise<CatalogueFacets> {
  const visible = and(...publicVisibilityConditions);

  const [categories, countryRows, providers, currencyRows, regionRows] = await Promise.all([
    db
      .selectDistinct({ slug: opportunityCategories.slug, name: opportunityCategories.name })
      .from(opportunities)
      .innerJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
      .where(visible)
      .orderBy(asc(opportunityCategories.name)),
    db
      .selectDistinct({ code: countries.code, name: countries.name })
      .from(opportunities)
      .innerJoin(countries, eq(opportunities.countryCode, countries.code))
      .where(visible)
      .orderBy(asc(countries.name)),
    db
      .selectDistinct({ slug: fundingProviders.slug, name: fundingProviders.name })
      .from(opportunities)
      .innerJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
      .where(visible)
      .orderBy(asc(fundingProviders.name)),
    db
      .selectDistinct({ code: currencies.code, name: currencies.name })
      .from(opportunities)
      .innerJoin(currencies, eq(opportunities.currencyCode, currencies.code))
      .where(visible)
      .orderBy(asc(currencies.code)),
    db
      .selectDistinct({ code: regions.code, name: regions.name })
      .from(opportunities)
      .innerJoin(regions, eq(opportunities.regionCode, regions.code))
      .where(visible)
      .orderBy(asc(regions.name)),
  ]);

  return {
    categories,
    countries: countryRows,
    providers,
    currencies: currencyRows,
    regions: regionRows,
  };
}

export async function countPublishedOpportunities(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(opportunities)
    .where(and(...publicVisibilityConditions));
  return Number(row?.value ?? 0);
}
