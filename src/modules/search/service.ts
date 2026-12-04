import "server-only";

import { sql, type SQL } from "drizzle-orm";

import type { Database } from "@/modules/database/client";
import type { FinancialInstrument, OpportunityType } from "@/modules/database/schema";

import type { OpportunitySearchInput, SearchSort } from "./schema";

/**
 * Public opportunity search.
 *
 * PostgreSQL full-text search over a weighted `search_vector` (title and
 * provider A, summary B, description C, instructions D), with a transparent
 * additive score. Every value is a bound parameter; the query string never
 * reaches SQL as text. Only `published` rows are visible to this service.
 */

export interface RelevanceBreakdown {
  readonly score: number;
  readonly titleExact: boolean;
  readonly titlePrefix: boolean;
  readonly providerMatch: boolean;
  readonly bodyMatch: boolean;
  readonly titleSimilarity: number;
  readonly explanation: string;
}

export interface OpportunitySearchItem {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly providerName: string;
  readonly providerSlug: string;
  readonly opportunityType: OpportunityType;
  readonly financialInstrument: FinancialInstrument | null;
  readonly currencyCode: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly rollingDeadline: boolean;
  readonly publishedAt: Date | null;
  readonly lastSourceCheckedAt: Date | null;
  readonly relevance: RelevanceBreakdown;
}

export interface FacetValue {
  readonly value: string;
  readonly count: number;
}

export interface OpportunitySearchResult {
  readonly items: readonly OpportunitySearchItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly pageCount: number;
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
  readonly sort: SearchSort;
  readonly query: string | null;
  readonly facets: {
    readonly categories: readonly FacetValue[];
    readonly instruments: readonly FacetValue[];
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

interface RawRow extends Record<string, unknown> {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly providerName: string;
  readonly providerSlug: string;
  readonly opportunityType: OpportunityType;
  readonly financialInstrument: FinancialInstrument | null;
  readonly currencyCode: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly rollingDeadline: boolean;
  readonly publishedAt: Date | null;
  readonly lastSourceCheckedAt: Date | null;
  readonly score: number;
  readonly titleExact: boolean;
  readonly titlePrefix: boolean;
  readonly providerMatch: boolean;
  readonly bodyMatch: boolean;
  readonly titleSimilarity: number;
}

function buildFilters(input: OpportunitySearchInput, query: string): SQL {
  const filters: SQL[] = [sql`o.status = 'published'`];

  if (input.category) filters.push(sql`o.opportunity_type = ${input.category}`);
  if (input.instrument) filters.push(sql`o.financial_instrument = ${input.instrument}`);
  if (input.currency) filters.push(sql`o.currency_code = ${input.currency}`);

  if (input.closingAfter) {
    filters.push(
      sql`(o.closes_at is null or o.closes_at >= ${input.closingAfter.toISOString()})`,
    );
  }
  if (input.country) {
    filters.push(sql`exists (
      select 1 from opportunity_countries c
      where c.opportunity_id = o.id and c.country_code = ${input.country}
    )`);
  }
  if (input.state) {
    // A state filter means "opportunities whose stated eligibility includes
    // this region", which is what an applicant actually needs to know.
    filters.push(sql`exists (
      select 1 from eligibility_criteria ec
      where ec.opportunity_id = o.id and ec.region_id = ${input.state}
    )`);
  }
  if (input.applicantType) {
    filters.push(sql`(
      exists (
        select 1 from opportunity_beneficiary_types b
        where b.opportunity_id = o.id and b.applicant_type_slug = ${input.applicantType}
      )
      or exists (
        select 1 from eligibility_criteria ec
        where ec.opportunity_id = o.id and ec.applicant_type_slug = ${input.applicantType}
      )
    )`);
  }
  if (input.sector) {
    filters.push(sql`exists (
      select 1 from eligibility_criteria ec
      where ec.opportunity_id = o.id and ec.sector_slug = ${input.sector}
    )`);
  }
  if (input.minAmount !== undefined || input.maxAmount !== undefined) {
    const min = input.minAmount ?? 0;
    const max = input.maxAmount ?? Number.MAX_SAFE_INTEGER;
    filters.push(sql`(
      coalesce(o.funding_max_minor, o.fixed_award_minor, o.funding_min_minor) is null
      or (
        coalesce(o.funding_max_minor, o.fixed_award_minor, o.funding_min_minor) >= ${min}
        and coalesce(o.funding_min_minor, o.fixed_award_minor, o.funding_max_minor) <= ${max}
      )
    )`);
  }

  if (query) {
    // Keyword matching is a filter, not only a ranking signal: without this a
    // query returns every published record and the total would be a lie.
    const pattern = `%${escapeLike(query)}%`;
    filters.push(sql`(
      o.search_vector @@ websearch_to_tsquery('english', ${query})
      or o.title ilike ${pattern}
      or exists (
        select 1 from funding_providers fp
        where fp.id = o.provider_id and fp.display_name ilike ${pattern}
      )
      or similarity(o.title, ${query}) > 0.3
    )`);
  }

  return sql.join(filters, sql` and `);
}

function orderBy(sort: SearchSort): SQL {
  switch (sort) {
    case "newest":
      return sql`o.published_at desc nulls last, o.id asc`;
    case "closing_soon":
      return sql`o.closes_at asc nulls last, o.id asc`;
    default:
      return sql`score desc, o.published_at desc nulls last, o.id asc`;
  }
}

function explain(row: RawRow, query: string): string {
  if (!query) return "No keyword search; ordered by the selected sort.";
  const parts: string[] = [];
  if (row.titleExact) parts.push("title matches the search exactly");
  else if (row.titlePrefix) parts.push("title begins with the search");
  if (row.providerMatch) parts.push("funder name matches");
  if (row.bodyMatch) parts.push("summary or description contains the terms");
  if (parts.length === 0) parts.push("matched on a weaker signal");
  return parts.join("; ");
}

export async function searchOpportunities(
  db: Database,
  input: OpportunitySearchInput,
): Promise<OpportunitySearchResult> {
  const query = input.q ?? "";
  const pattern = `%${escapeLike(query)}%`;
  const prefix = `${escapeLike(query)}%`;
  const where = buildFilters(input, query);
  const offset = (input.page - 1) * input.pageSize;
  const sort = input.sort ?? (query ? "relevance" : "newest");

  const rows = await db.execute<RawRow>(sql`
    select
      o.id, o.slug, o.title, o.summary,
      p.display_name as "providerName", p.slug as "providerSlug",
      o.opportunity_type as "opportunityType",
      o.financial_instrument as "financialInstrument",
      o.currency_code as "currencyCode",
      o.funding_min_minor as "fundingMinMinor",
      o.funding_max_minor as "fundingMaxMinor",
      o.fixed_award_minor as "fixedAwardMinor",
      o.opens_at as "opensAt", o.closes_at as "closesAt",
      o.rolling_deadline as "rollingDeadline",
      o.published_at as "publishedAt",
      o.last_source_checked_at as "lastSourceCheckedAt",
      (
        case when lower(o.title) = lower(${query}) then 4.0 else 0.0 end
        + case when o.title ilike ${prefix} then 1.5 else 0.0 end
        + coalesce(ts_rank_cd(o.search_vector, q.tsq, 32), 0) * 2.0
        + case when p.display_name ilike ${pattern} then 0.8 else 0.0 end
        + coalesce(similarity(o.title, ${query}), 0) * 0.5
      )::float8 as "score",
      (lower(o.title) = lower(${query})) as "titleExact",
      (o.title ilike ${prefix}) as "titlePrefix",
      (p.display_name ilike ${pattern}) as "providerMatch",
      (o.search_vector @@ q.tsq) as "bodyMatch",
      coalesce(similarity(o.title, ${query}), 0)::float8 as "titleSimilarity"
    from opportunities o
    join funding_providers p on p.id = o.provider_id
    cross join (select websearch_to_tsquery('english', ${query}) as tsq) q
    where ${where}
    order by ${orderBy(sort)}
    limit ${input.pageSize} offset ${offset}
  `);

  const [countRow] = await db.execute<{ total: number }>(sql`
    select count(*)::int as "total"
    from opportunities o
    where ${where}
  `);

  const categoryFacets = await db.execute<{ value: string; count: number }>(sql`
    select o.opportunity_type::text as "value", count(*)::int as "count"
    from opportunities o where ${where}
    group by 1 order by 2 desc, 1 asc
  `);
  const instrumentFacets = await db.execute<{ value: string; count: number }>(sql`
    select o.financial_instrument::text as "value", count(*)::int as "count"
    from opportunities o
    where ${where} and o.financial_instrument is not null
    group by 1 order by 2 desc, 1 asc
  `);

  const total = countRow?.total ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / input.pageSize);

  return {
    items: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      providerName: row.providerName,
      providerSlug: row.providerSlug,
      opportunityType: row.opportunityType,
      financialInstrument: row.financialInstrument,
      currencyCode: row.currencyCode,
      fundingMinMinor: row.fundingMinMinor,
      fundingMaxMinor: row.fundingMaxMinor,
      fixedAwardMinor: row.fixedAwardMinor,
      opensAt: row.opensAt,
      closesAt: row.closesAt,
      rollingDeadline: row.rollingDeadline,
      publishedAt: row.publishedAt,
      lastSourceCheckedAt: row.lastSourceCheckedAt,
      relevance: {
        score: Number(row.score ?? 0),
        titleExact: row.titleExact ?? false,
        titlePrefix: row.titlePrefix ?? false,
        providerMatch: row.providerMatch ?? false,
        bodyMatch: row.bodyMatch ?? false,
        titleSimilarity: Number(row.titleSimilarity ?? 0),
        explanation: explain(row, query),
      },
    })),
    total,
    page: input.page,
    pageSize: input.pageSize,
    pageCount,
    hasNext: input.page < pageCount,
    hasPrevious: input.page > 1,
    sort,
    query: input.q ?? null,
    facets: { categories: categoryFacets, instruments: instrumentFacets },
  };
}
