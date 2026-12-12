import { and, asc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
} from '@/server/db/schema';
import type { ApplicantType, FundingType } from '@/server/db/schema/enums';
import { effectiveAmount, publicVisibilityConditions } from '@/modules/opportunities/repository';
import { formatAmountRange } from '@/lib/money';
import { AURIELA_LIMITS, type RetrievedRecord } from './contract';

export type RetrievalIntent = {
  terms: string[];
  countryCodes: string[];
  fundingTypes: FundingType[];
  applicantTypes: ApplicantType[];
};

/**
 * Extra bounds AURIELA's intent parser can supply on top of the base intent. They
 * live here as a structural extension so `retrieval.ts` does not depend on the
 * parser, which depends on it.
 */
export type RetrievalOverrides = {
  closesWithinDays?: number | null;
  amountFloor?: { amount: string; currencyCode: string } | null;
  amountCeiling?: { amount: string; currencyCode: string } | null;
};

export type RetrievalOutcome = {
  records: RetrievedRecord[];
  /** False when no published, verified, non-expired record matched. */
  matched: boolean;
  intent: RetrievalIntent;
  /** How the result was produced, kept for audit. */
  strategy: 'terms' | 'filters_only' | 'no_match' | 'eligibility' | 'catalogue' | 'clarification';
};

const STOPWORDS = new Set([
  'a',
  'about',
  'after',
  'all',
  'also',
  'am',
  'an',
  'and',
  'any',
  'apply',
  'application',
  'applications',
  'are',
  'as',
  'at',
  'available',
  'be',
  'been',
  'before',
  'between',
  'both',
  'but',
  'by',
  'can',
  'compare',
  'could',
  'currently',
  'do',
  'does',
  'explain',
  'find',
  'for',
  'from',
  'get',
  'give',
  'has',
  'have',
  'help',
  'how',
  'i',
  'if',
  'in',
  'is',
  'it',
  'its',
  'list',
  'me',
  'more',
  'most',
  'my',
  'need',
  'of',
  'on',
  'open',
  'or',
  'our',
  'please',
  'prepare',
  'require',
  'requires',
  'show',
  'should',
  'so',
  'some',
  'support',
  'supports',
  'tell',
  'than',
  'that',
  'the',
  'their',
  'them',
  'there',
  'these',
  'they',
  'this',
  'to',
  'up',
  'us',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
  'funding',
  'fund',
  'funds',
  'opportunity',
  'opportunities',
  'programme',
  'programmes',
  'program',
  'programs',
  'scheme',
  'schemes',
  'current',
  'right',
  'now',
  // Captured as structured filters instead, so keeping them as text terms would
  // only narrow the query further.
  'grants',
  'loans',
  'scholarships',
  'fellowships',
  'prizes',
  'awards',
  'tenders',
  'startups',
  'smes',
  'ngos',
  'universities',
  'hospitals',
  'researchers',
  'students',
  'nonprofits',
]);

const FUNDING_TYPE_HINTS: { pattern: RegExp; types: FundingType[] }[] = [
  { pattern: /\bgrant(s)?\b|\bdonation(s)?\b/i, types: ['grant'] },
  { pattern: /\bloan(s)?\b|\bcredit line\b|\bdebt\b/i, types: ['loan'] },
  { pattern: /\bscholarship(s)?\b|\bbursar(y|ies)\b/i, types: ['scholarship'] },
  { pattern: /\bfellowship(s)?\b/i, types: ['fellowship'] },
  {
    pattern: /\bprize(s)?\b|\baward(s)?\b|\bcompetition(s)?\b|\bchallenge(s)?\b/i,
    types: ['prize'],
  },
  { pattern: /\baccelerator(s)?\b|\bincubator(s)?\b|\bincubation\b/i, types: ['accelerator'] },
  { pattern: /\bresearch\b|\br&d\b/i, types: ['research'] },
  {
    pattern: /\bequity\b|\bventure capital\b|\bvc\b|\bangel\b/i,
    types: ['equity', 'venture_capital', 'angel_investment'],
  },
  {
    pattern: /\btender(s)?\b|\bprocurement\b|\bcontract(s)?\b/i,
    types: ['procurement', 'government_procurement', 'corporate_procurement'],
  },
  { pattern: /\bguarantee(s)?\b/i, types: ['guarantee'] },
  { pattern: /\bsubsid(y|ies)\b/i, types: ['subsidy'] },
  { pattern: /\btechnical assistance\b/i, types: ['technical_assistance'] },
];

const APPLICANT_HINTS: { pattern: RegExp; types: ApplicantType[] }[] = [
  {
    pattern: /\bstartup(s)?\b|\bstart-up(s)?\b|\bearly[- ]stage\b|\bseed\b/i,
    types: ['startup', 'entrepreneur'],
  },
  {
    pattern: /\bsme(s)?\b|\bsmall business(es)?\b|\bsmall and medium\b|\bmsme(s)?\b/i,
    types: ['sme', 'entrepreneur'],
  },
  {
    pattern: /\bngo(s)?\b|\bnon[- ]?profit(s)?\b|\bcharit(y|ies)\b|\bcivil society\b/i,
    types: ['ngo', 'nonprofit'],
  },
  {
    pattern:
      /\bhospital(s)?\b|\bclinic(s)?\b|\bhealth(care)? (provider|organisation|organization|facility|institution)s?\b|\bhealth system(s)?\b/i,
    types: ['hospital'],
  },
  { pattern: /\buniversit(y|ies)\b|\bcollege(s)?\b|\bhigher education\b/i, types: ['university'] },
  {
    pattern: /\bresearch institute(s)?\b|\bresearch institution(s)?\b|\bresearcher(s)?\b/i,
    types: ['research_institute', 'researcher'],
  },
  { pattern: /\bstudent(s)?\b|\bundergraduate(s)?\b|\bpostgraduate(s)?\b/i, types: ['student'] },
  {
    pattern: /\bgovernment(s)?\b|\bpublic institution(s)?\b|\bagenc(y|ies)\b|\bministr(y|ies)\b/i,
    types: ['government'],
  },
  { pattern: /\bcooperative(s)?\b|\bco-op(s)?\b/i, types: ['cooperative'] },
  { pattern: /\bindividual(s)?\b|\bfreelance(r|rs)\b|\bsole trader(s)?\b/i, types: ['individual'] },
];

/** Demonyns and short forms the seeded country names do not cover. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  NG: ['nigerian', 'naira'],
  KE: ['kenyan'],
  GH: ['ghanaian'],
  ZA: ['south african'],
  EG: ['egyptian'],
  IN: ['indian'],
  CA: ['canadian'],
  BR: ['brazilian'],
  DE: ['german'],
  FR: ['french'],
  NL: ['dutch'],
  SE: ['swedish'],
  CH: ['swiss'],
  JP: ['japanese'],
  CN: ['chinese'],
  AU: ['australian'],
  BE: ['belgian'],
  DK: ['danish'],
  NO: ['norwegian'],
  SN: ['senegalese'],
  CI: ['ivorian'],
  SA: ['saudi'],
  AE: ['emirati'],
  GB: ['uk', 'british', 'britain'],
  US: ['usa', 'american', 'united states of america'],
};

/**
 * Turns a question into structured filters plus search terms. Pure and
 * database-free apart from the country list it is given, so it is unit tested
 * without a database.
 */
export function deriveRetrievalIntent(
  question: string,
  countryList: { code: string; name: string }[],
): RetrievalIntent {
  const text = question.toLowerCase();

  const countryCodes = countryList
    .filter((country) => {
      const name = country.name.toLowerCase();
      if (new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)) {
        return true;
      }
      const aliases = COUNTRY_ALIASES[country.code] ?? [];
      return aliases.some((alias) => new RegExp(`\\b${alias}\\b`).test(text));
    })
    .map((country) => country.code);

  const fundingTypes = new Set<FundingType>();
  for (const hint of FUNDING_TYPE_HINTS) {
    if (hint.pattern.test(question)) hint.types.forEach((type) => fundingTypes.add(type));
  }

  const applicantTypes = new Set<ApplicantType>();
  for (const hint of APPLICANT_HINTS) {
    if (hint.pattern.test(question)) hint.types.forEach((type) => applicantTypes.add(type));
  }

  const terms = [
    ...new Set(
      text
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token))
        .slice(0, 10),
    ),
  ];

  return {
    terms,
    countryCodes,
    fundingTypes: [...fundingTypes],
    applicantTypes: [...applicantTypes],
  };
}

function enumArray(values: string[], cast: string): SQL {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::${sql.raw(cast)}`;
}

/** OR-joined prefix query, so one unfamiliar word cannot empty the result set. */
function termsQuery(terms: string[]): SQL | null {
  const tokens = terms.filter((term) => /^[a-z0-9]+$/.test(term));
  if (tokens.length === 0) return null;
  const expression = tokens.map((token) => `${token}:*`).join(' | ');
  return sql`${opportunities.searchVector} @@ to_tsquery('english', ${expression})`;
}

const recordSelection = {
  id: opportunities.id,
  slug: opportunities.slug,
  title: opportunities.title,
  summary: opportunities.summary,
  description: opportunities.description,
  fundingType: opportunities.fundingType,
  providerName: fundingProviders.name,
  countryName: countries.name,
  countryCode: opportunities.countryCode,
  currencyCode: opportunities.currencyCode,
  amountMin: opportunities.amountMin,
  amountMax: opportunities.amountMax,
  amountFixed: opportunities.amountFixed,
  amountIsEstimate: opportunities.amountIsEstimate,
  closesAt: opportunities.closesAt,
  deadlineTimezone: opportunities.deadlineTimezone,
  applicantTypes: opportunities.applicantTypes,
  categorySlug: opportunityCategories.slug,
  categoryName: opportunityCategories.name,
  eligibilitySummary: opportunities.eligibilitySummary,
  officialUrl: opportunities.officialUrl,
  sourceName: opportunitySources.name,
  sourceUrl: opportunitySources.url,
  lastVerifiedAt: opportunities.lastVerifiedAt,
  verificationStatus: opportunities.verificationStatus,
};

type RecordRow = Awaited<ReturnType<typeof selectRecordRow>>[number];

function selectRecordRow(db: AppDatabase) {
  return db
    .select(recordSelection)
    .from(opportunities)
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id));
}

function toRecord(
  row: RecordRow,
  requirements: RetrievedRecord['eligibilityRequirements'],
): RetrievedRecord {
  const amountLabel = formatAmountRange({
    amountMin: row.amountMin,
    amountMax: row.amountMax,
    amountFixed: row.amountFixed,
    currencyCode: row.currencyCode,
    isEstimate: row.amountIsEstimate,
  });

  return {
    opportunityId: row.id,
    slug: row.slug,
    title: row.title,
    summary: truncate(row.summary),
    fundingType: row.fundingType,
    providerName: row.providerName,
    countryName: row.countryName,
    countryCode: row.countryCode,
    currencyCode: row.currencyCode,
    amountLabel,
    closesAt: row.closesAt ? row.closesAt.toISOString() : null,
    deadlineTimezone: row.deadlineTimezone,
    applicantTypes: row.applicantTypes,
    categorySlug: row.categorySlug,
    categoryName: row.categoryName,
    eligibilitySummary: truncate(row.eligibilitySummary),
    eligibilityRequirements: requirements,
    description: truncate(row.description),
    officialUrl: row.officialUrl,
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    verificationStatus: row.verificationStatus,
  };
}

/**
 * Loads exactly one record under the same visibility rule. Used when AURIELA is
 * asked to explain a specific match, where free-text retrieval could return a
 * different programme than the one being explained.
 */
export async function retrieveOpportunityRecord(
  db: AppDatabase,
  opportunityId: string,
  options: { now?: Date } = {},
): Promise<RetrievedRecord | null> {
  const now = options.now ?? new Date();
  const notExpired = or(isNull(opportunities.closesAt), sql`${opportunities.closesAt} > ${now}`);

  const [row] = await selectRecordRow(db)
    .where(and(eq(opportunities.id, opportunityId), ...publicVisibilityConditions, notExpired))
    .limit(1);

  if (!row) return null;

  const requirementRows = await db
    .select({
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
    })
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, row.id))
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label))
    .limit(8);

  return toRecord(
    row,
    requirementRows.map((requirement) => ({
      label: requirement.label,
      description: requirement.description,
      mandatory: requirement.isMandatory,
    })),
  );
}

/**
 * Loads a known set of records in two queries — one for the records, one for all
 * their requirements — so a ranked result set never turns into a query per row.
 * Records that are no longer publicly visible are simply absent from the result.
 */
export async function retrieveRecordsByIds(
  db: AppDatabase,
  opportunityIds: readonly string[],
  options: { now?: Date } = {},
): Promise<RetrievedRecord[]> {
  if (opportunityIds.length === 0) return [];

  const now = options.now ?? new Date();
  const ids = [...new Set(opportunityIds)];
  const notExpired = or(isNull(opportunities.closesAt), sql`${opportunities.closesAt} > ${now}`);

  const rows = await db
    .select(recordSelection)
    .from(opportunities)
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .leftJoin(countries, eq(opportunities.countryCode, countries.code))
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .where(and(inArray(opportunities.id, ids), ...publicVisibilityConditions, notExpired))
    .limit(Math.min(ids.length, 12));

  if (rows.length === 0) return [];

  const requirementRows = await db
    .select({
      opportunityId: eligibilityRequirements.opportunityId,
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
    })
    .from(eligibilityRequirements)
    .where(
      inArray(
        eligibilityRequirements.opportunityId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label));

  const requirementsByOpportunity = new Map<string, RetrievedRecord['eligibilityRequirements']>();
  for (const requirement of requirementRows) {
    const list = requirementsByOpportunity.get(requirement.opportunityId) ?? [];
    if (list.length < 8) {
      list.push({
        label: requirement.label,
        description: requirement.description,
        mandatory: requirement.isMandatory,
      });
    }
    requirementsByOpportunity.set(requirement.opportunityId, list);
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids
    .map((id) => byId.get(id))
    .filter((row): row is RecordRow => Boolean(row))
    .map((row) => toRecord(row, requirementsByOpportunity.get(row.id) ?? []));
}

/**
 * Retrieves the records AURIELA may answer from: published, human-verified,
 * not deleted and not past their deadline. Nothing else is ever returned, so a
 * draft, an unverified record or an expired programme cannot be cited.
 */
export async function retrieveOpportunities(
  db: AppDatabase,
  question: string,
  options: {
    now?: Date;
    limit?: number;
    /** A richer intent from the parser; falls back to parsing the question here. */
    intent?: RetrievalIntent & RetrievalOverrides;
  } = {},
): Promise<RetrievalOutcome> {
  const now = options.now ?? new Date();
  const limit = Math.min(options.limit ?? AURIELA_LIMITS.retrievedRecords, 10);

  const countryList = await db
    .select({ code: countries.code, name: countries.name })
    .from(countries)
    .where(eq(countries.isActive, true));

  const intent: RetrievalIntent & RetrievalOverrides =
    options.intent ?? deriveRetrievalIntent(question, countryList);

  const notExpired = or(isNull(opportunities.closesAt), sql`${opportunities.closesAt} > ${now}`);

  const baseConditions: SQL[] = [...publicVisibilityConditions, notExpired as SQL];

  if (intent.closesWithinDays && intent.closesWithinDays > 0) {
    const until = new Date(now.getTime() + intent.closesWithinDays * 24 * 60 * 60 * 1000);
    baseConditions.push(sql`${opportunities.closesAt} <= ${until}`);
  }

  // Amount bounds compare like with like, and a record with no stated amount
  // cannot satisfy either bound: unknown financial information is not a match.
  if (intent.amountFloor) {
    baseConditions.push(eq(opportunities.currencyCode, intent.amountFloor.currencyCode));
    baseConditions.push(gte(effectiveAmount, sql`${intent.amountFloor.amount}::numeric`));
  }
  if (intent.amountCeiling) {
    baseConditions.push(eq(opportunities.currencyCode, intent.amountCeiling.currencyCode));
    baseConditions.push(lte(effectiveAmount, sql`${intent.amountCeiling.amount}::numeric`));
  }

  if (intent.fundingTypes.length > 0) {
    baseConditions.push(inArray(opportunities.fundingType, intent.fundingTypes));
  }
  if (intent.countryCodes.length > 0) {
    baseConditions.push(inArray(opportunities.countryCode, intent.countryCodes));
  }
  if (intent.applicantTypes.length > 0) {
    baseConditions.push(
      sql`${opportunities.applicantTypes} && ${enumArray(intent.applicantTypes, 'applicant_type[]')}`,
    );
  }

  const termCondition = termsQuery(intent.terms);
  const tsExpression = intent.terms
    .filter((term) => /^[a-z0-9]+$/.test(term))
    .map((term) => `${term}:*`)
    .join(' | ');
  const rank = tsExpression
    ? sql<number>`ts_rank_cd(${opportunities.searchVector}, to_tsquery('english', ${tsExpression}))`
    : sql<number>`0`;

  const runQuery = async (withTerms: boolean) => {
    const conditions =
      withTerms && termCondition ? [...baseConditions, termCondition] : baseConditions;

    return db
      .select(recordSelection)
      .from(opportunities)
      .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
      .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
      .leftJoin(countries, eq(opportunities.countryCode, countries.code))
      .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
      .where(and(...conditions))
      .orderBy(
        ...(tsExpression ? [sql`${rank} desc`] : []),
        sql`${opportunities.publishedAt} desc nulls last`,
        asc(opportunities.id),
      )
      .limit(limit);
  };

  let strategy: RetrievalOutcome['strategy'] = 'terms';
  let rows = await runQuery(true);

  if (
    rows.length === 0 &&
    (intent.fundingTypes.length > 0 ||
      intent.countryCodes.length > 0 ||
      intent.applicantTypes.length > 0)
  ) {
    // The structured filters are the reliable part of the intent; retry without
    // free-text terms before concluding that nothing matches.
    strategy = 'filters_only';
    rows = await runQuery(false);
  }

  if (rows.length === 0) {
    return { records: [], matched: false, intent, strategy: 'no_match' };
  }

  const requirementRows = await db
    .select({
      opportunityId: eligibilityRequirements.opportunityId,
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
      sortOrder: eligibilityRequirements.sortOrder,
    })
    .from(eligibilityRequirements)
    .where(
      inArray(
        eligibilityRequirements.opportunityId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label));

  const requirementsByOpportunity = new Map<string, RetrievedRecord['eligibilityRequirements']>();
  for (const requirement of requirementRows) {
    const list = requirementsByOpportunity.get(requirement.opportunityId) ?? [];
    if (list.length < 8) {
      list.push({
        label: requirement.label,
        description: requirement.description,
        mandatory: requirement.isMandatory,
      });
    }
    requirementsByOpportunity.set(requirement.opportunityId, list);
  }

  const records = rows.map((row) => toRecord(row, requirementsByOpportunity.get(row.id) ?? []));

  return { records, matched: true, intent, strategy };
}

function truncate(value: string | null): string | null {
  if (!value) return null;
  return value.length > AURIELA_LIMITS.descriptionMaxLength
    ? `${value.slice(0, AURIELA_LIMITS.descriptionMaxLength)}…`
    : value;
}
