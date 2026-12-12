/**
 * Public opportunity intelligence.
 *
 * Every query in this module starts from `publicVisibilityConditions`, the same
 * rule the public catalogue uses. A draft, an unverified record, a withdrawn or
 * deleted record can never appear in a public metric, exactly as it can never
 * appear in the catalogue. Amounts are never summed: an award amount describes
 * one award, and adding awards across currencies and programmes would invent a
 * figure the records do not support.
 */
import { and, count, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  fundingProviders,
  opportunityCategories,
  opportunities,
} from '@/server/db/schema';
import { publicVisibilityConditions } from '@/modules/opportunities/repository';
import { FUNDING_TYPE_LABELS } from '@/modules/opportunities/labels';
import type { CohortRow } from './privacy';
import type { AnalyticsRange } from './range';

export type OpportunityMetricRow = {
  id: string;
  slug: string;
  title: string;
  providerName: string | null;
  countryName: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  closesAt: Date | null;
  publishedAt: Date | null;
  lastVerifiedAt: Date | null;
};

export type FreshnessBucket = { key: string; label: string; count: number };

export type CatalogueAnalytics = {
  totals: {
    published: number;
    publishedInRange: number;
    closingSoon: number;
    closingInRange: number;
    expiredButPublished: number;
    multiCountry: number;
    withStatedAmount: number;
    withoutStatedAmount: number;
    fixedAwards: number;
    rangeAwards: number;
    estimatedAmounts: number;
    missingDeadline: number;
  };
  byFundingType: CohortRow[];
  byCategory: CohortRow[];
  byCountry: CohortRow[];
  byCurrency: CohortRow[];
  byApplicantType: CohortRow[];
  freshness: FreshnessBucket[];
  recentlyPublished: OpportunityMetricRow[];
  closingSoonList: OpportunityMetricRow[];
};

const CLOSING_SOON_DAYS = 30;

/** Records whose publication date falls inside the selected window. */
function publishedWithin(range: AnalyticsRange): SQL {
  if (!range.start) return sql`true`;
  return sql`${opportunities.publishedAt} >= ${range.start} and ${opportunities.publishedAt} < ${range.endExclusive}`;
}

function closesWithin(range: AnalyticsRange): SQL {
  if (!range.start) return sql`${opportunities.closesAt} is not null`;
  return sql`${opportunities.closesAt} >= ${range.start} and ${opportunities.closesAt} < ${range.endExclusive}`;
}

function toCohorts(
  rows: { key: string | null; label: string | null; count: number }[],
): CohortRow[] {
  return rows.map((row) => ({
    key: row.key ?? 'not_stated',
    label: row.label ?? 'Not stated',
    count: Number(row.count),
  }));
}

export async function loadCatalogueAnalytics(
  db: AppDatabase,
  input: { range: AnalyticsRange; now?: Date },
): Promise<CatalogueAnalytics> {
  const now = input.now ?? new Date();
  const { range } = input;
  const soon = new Date(now.getTime() + CLOSING_SOON_DAYS * 86_400_000);
  const visible = and(...publicVisibilityConditions);

  const [totalsRow] = await db
    .select({
      published: sql<number>`count(*)::int`,
      publishedInRange: sql<number>`count(*) filter (where ${publishedWithin(range)})::int`,
      closingSoon: sql<number>`count(*) filter (where ${opportunities.closesAt} >= ${now} and ${opportunities.closesAt} <= ${soon})::int`,
      closingInRange: sql<number>`count(*) filter (where ${closesWithin(range)})::int`,
      expiredButPublished: sql<number>`count(*) filter (where ${opportunities.closesAt} is not null and ${opportunities.closesAt} < ${now})::int`,
      multiCountry: sql<number>`count(*) filter (where ${opportunities.geographicScope}::text <> 'national')::int`,
      withStatedAmount: sql<number>`count(*) filter (where coalesce(${opportunities.amountFixed}, ${opportunities.amountMax}, ${opportunities.amountMin}) is not null)::int`,
      withoutStatedAmount: sql<number>`count(*) filter (where coalesce(${opportunities.amountFixed}, ${opportunities.amountMax}, ${opportunities.amountMin}) is null)::int`,
      fixedAwards: sql<number>`count(*) filter (where ${opportunities.amountFixed} is not null)::int`,
      rangeAwards: sql<number>`count(*) filter (where ${opportunities.amountFixed} is null and (${opportunities.amountMin} is not null or ${opportunities.amountMax} is not null))::int`,
      estimatedAmounts: sql<number>`count(*) filter (where ${opportunities.amountIsEstimate})::int`,
      missingDeadline: sql<number>`count(*) filter (where ${opportunities.closesAt} is null)::int`,
    })
    .from(opportunities)
    .where(visible);

  const totals = {
    published: Number(totalsRow?.published ?? 0),
    publishedInRange: Number(totalsRow?.publishedInRange ?? 0),
    closingSoon: Number(totalsRow?.closingSoon ?? 0),
    closingInRange: Number(totalsRow?.closingInRange ?? 0),
    expiredButPublished: Number(totalsRow?.expiredButPublished ?? 0),
    multiCountry: Number(totalsRow?.multiCountry ?? 0),
    withStatedAmount: Number(totalsRow?.withStatedAmount ?? 0),
    withoutStatedAmount: Number(totalsRow?.withoutStatedAmount ?? 0),
    fixedAwards: Number(totalsRow?.fixedAwards ?? 0),
    rangeAwards: Number(totalsRow?.rangeAwards ?? 0),
    estimatedAmounts: Number(totalsRow?.estimatedAmounts ?? 0),
    missingDeadline: Number(totalsRow?.missingDeadline ?? 0),
  };

  const [byFundingTypeRaw, byCategory, byCountry, byCurrency, byApplicantType, freshnessRows] =
    await Promise.all([
      db
        .select({ key: opportunities.fundingType, total: count() })
        .from(opportunities)
        .where(visible)
        .groupBy(opportunities.fundingType)
        .orderBy(desc(count())),
      db
        .select({
          key: sql<string | null>`${opportunityCategories.slug}`,
          label: sql<string | null>`${opportunityCategories.name}`,
          count: sql<number>`count(*)::int`,
        })
        .from(opportunities)
        .innerJoin(opportunityCategories, eq(opportunityCategories.id, opportunities.categoryId))
        .where(visible)
        .groupBy(opportunityCategories.slug, opportunityCategories.name)
        .orderBy(sql`count(*) desc`)
        .limit(15)
        .then(toCohorts),
      db
        .select({
          key: sql<string | null>`${countries.code}`,
          label: sql<string | null>`${countries.name}`,
          count: sql<number>`count(*)::int`,
        })
        .from(opportunities)
        .innerJoin(countries, eq(countries.code, opportunities.countryCode))
        .where(visible)
        .groupBy(countries.code, countries.name)
        .orderBy(sql`count(*) desc`)
        .limit(15)
        .then(toCohorts),
      db
        .select({
          key: sql<string | null>`${opportunities.currencyCode}`,
          label: sql<string | null>`${opportunities.currencyCode}`,
          count: sql<number>`count(*)::int`,
        })
        .from(opportunities)
        .where(and(visible, sql`${opportunities.currencyCode} is not null`))
        .groupBy(opportunities.currencyCode)
        .orderBy(sql`count(*) desc`)
        .limit(15)
        .then(toCohorts),
      db
        .select({
          key: sql<string>`type_value::text`,
          total: sql<number>`count(*)::int`,
        })
        .from(
          sql`(select unnest(${opportunities.applicantTypes}) as type_value from ${opportunities} where ${visible}) as expanded`,
        )
        .groupBy(sql`type_value`)
        .orderBy(sql`count(*) desc`),
      db
        .select({
          key: sql<string>`case
            when ${opportunities.lastVerifiedAt} is null then 'missing'
            when ${opportunities.lastVerifiedAt} >= ${new Date(now.getTime() - 30 * 86_400_000)} then '0_30'
            when ${opportunities.lastVerifiedAt} >= ${new Date(now.getTime() - 90 * 86_400_000)} then '31_90'
            when ${opportunities.lastVerifiedAt} >= ${new Date(now.getTime() - 180 * 86_400_000)} then '91_180'
            else 'over_180'
          end`,
          total: sql<number>`count(*)::int`,
        })
        .from(opportunities)
        .where(visible)
        // Group by ordinal: the thresholds are bound parameters, so repeating the
        // expression would bind them twice and Postgres would not match the two.
        .groupBy(sql`1`),
    ]);

  const selection = {
    id: opportunities.id,
    slug: opportunities.slug,
    title: opportunities.title,
    providerName: fundingProviders.name,
    countryName: countries.name,
    currencyCode: opportunities.currencyCode,
    amountMin: opportunities.amountMin,
    amountMax: opportunities.amountMax,
    amountFixed: opportunities.amountFixed,
    amountIsEstimate: opportunities.amountIsEstimate,
    closesAt: opportunities.closesAt,
    publishedAt: opportunities.publishedAt,
    lastVerifiedAt: opportunities.lastVerifiedAt,
  };

  const [recentlyPublished, closingSoonList] = await Promise.all([
    db
      .select(selection)
      .from(opportunities)
      .leftJoin(countries, eq(countries.code, opportunities.countryCode))
      .leftJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
      .where(
        and(
          visible,
          sql`${opportunities.publishedAt} is not null`,
          range.start ? gte(opportunities.publishedAt, range.start) : undefined,
          lt(opportunities.publishedAt, range.endExclusive),
        ),
      )
      .orderBy(desc(opportunities.publishedAt))
      .limit(10),
    db
      .select(selection)
      .from(opportunities)
      .leftJoin(countries, eq(countries.code, opportunities.countryCode))
      .leftJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
      .where(and(visible, gte(opportunities.closesAt, now), lt(opportunities.closesAt, soon)))
      .orderBy(opportunities.closesAt)
      .limit(10),
  ]);

  const freshnessLabels: Record<string, string> = {
    '0_30': 'Verified in the last 30 days',
    '31_90': 'Verified 31–90 days ago',
    '91_180': 'Verified 91–180 days ago',
    over_180: 'Verified more than 180 days ago',
    missing: 'No verification date recorded',
  };
  const order = ['0_30', '31_90', '91_180', 'over_180', 'missing'];

  return {
    totals,
    byFundingType: byFundingTypeRaw.map((row) => ({
      key: row.key,
      label: FUNDING_TYPE_LABELS[row.key] ?? row.key,
      count: Number(row.total),
    })),
    byCategory,
    byCountry,
    byCurrency,
    byApplicantType: byApplicantType.map((row) => ({
      key: row.key,
      label: row.key.replace(/_/g, ' '),
      count: Number(row.total),
    })),
    freshness: order.map((key) => ({
      key,
      label: freshnessLabels[key]!,
      count: Number(freshnessRows.find((row) => row.key === key)?.total ?? 0),
    })),
    recentlyPublished,
    closingSoonList,
  };
}
