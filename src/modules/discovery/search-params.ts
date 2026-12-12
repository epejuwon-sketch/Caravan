import { applicantType, fundingModel, fundingType } from '@/server/db/schema/enums';
import type { ApplicantType, FundingModel, FundingType } from '@/server/db/schema/enums';

export type SearchParamInput = Record<string, string | string[] | undefined>;

/** How a catalogue result set is ordered. `relevance` needs a search term. */
export const CATALOGUE_SORTS = [
  'relevance',
  'deadline',
  'newest',
  'oldest',
  'award_desc',
  'award_asc',
] as const;

export type CatalogueSort = (typeof CATALOGUE_SORTS)[number];

/**
 * Public availability, derived from the deadline. This is the only "status" the
 * catalogue exposes: unpublished records are never visible, so draft, review,
 * rejected and withdrawn states must not leak through a filter.
 */
export const CATALOGUE_STATUSES = ['open', 'closing_soon', 'rolling', 'closed'] as const;

export type CatalogueStatus = (typeof CATALOGUE_STATUSES)[number];

export type CatalogueSearch = {
  query?: string;
  fundingTypes: FundingType[];
  categorySlugs: string[];
  countryCodes: string[];
  regionCode?: string;
  applicantTypes: ApplicantType[];
  fundingModel?: FundingModel;
  providerSlug?: string;
  currencyCode?: string;
  amountMin?: string;
  amountMax?: string;
  closesFrom?: string;
  closesTo?: string;
  status?: CatalogueStatus;
  sort: CatalogueSort;
  page: number;
};

export type ParsedSearch = {
  values: CatalogueSearch;
  /** Filter keys that were supplied but rejected; surfaced so users are never silently misled. */
  rejected: string[];
};

export const PAGE_SIZE = 24;
export const MAX_PAGE = 200;
const MAX_QUERY_LENGTH = 120;
const MAX_MULTI_VALUES = 10;
const COUNTRY_CODE = /^[A-Za-z]{2}$/;
const CURRENCY_CODE = /^[A-Za-z]{3}$/;
const REGION_CODE = /^[a-z0-9_-]{2,32}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,15}(\.\d{1,2})?$/;
const MAX_AMOUNT = 1_000_000_000_000;

function toArray(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((entry) => entry.split(','));
}

function firstValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** Parses a repeatable enum param, keeping only known values. */
function enumValues<T extends string>(
  raw: string[],
  allowed: readonly T[],
  rejected: string[],
  key: string,
): T[] {
  const kept: T[] = [];
  let invalid = false;
  for (const entry of raw) {
    const value = entry.trim();
    if (!value) continue;
    if ((allowed as readonly string[]).includes(value)) {
      kept.push(value as T);
    } else {
      invalid = true;
    }
  }
  if (invalid) rejected.push(key);
  return unique(kept).slice(0, MAX_MULTI_VALUES);
}

function parseAmount(raw: string | undefined, key: string, rejected: string[]): string | undefined {
  if (!raw) return undefined;
  const normalised = raw.replace(/,/g, '').trim();
  if (!AMOUNT.test(normalised) || Number(normalised) > MAX_AMOUNT) {
    rejected.push(key);
    return undefined;
  }
  return normalised;
}

function parseDate(raw: string | undefined, key: string, rejected: string[]): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (!ISO_DATE.test(value)) {
    rejected.push(key);
    return undefined;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(value)) {
    rejected.push(key);
    return undefined;
  }
  return value;
}

/**
 * Parses untrusted URL search params into a typed filter object. Invalid values
 * are dropped and reported instead of being passed to the database, and every
 * list is bounded so a crafted URL cannot turn into an unbounded query.
 */
export function parseCatalogueSearchParams(input: SearchParamInput): ParsedSearch {
  const rejected: string[] = [];

  const rawQuery = firstValue(input.q)?.trim();
  let query: string | undefined;
  if (rawQuery) {
    if (rawQuery.length <= MAX_QUERY_LENGTH) {
      query = rawQuery;
    } else {
      rejected.push('q');
    }
  }

  const fundingTypes = enumValues(toArray(input.type), fundingType.enumValues, rejected, 'type');
  const applicantTypes = enumValues(
    toArray(input.applicant),
    applicantType.enumValues,
    rejected,
    'applicant',
  );
  const models = enumValues(toArray(input.model), fundingModel.enumValues, rejected, 'model');

  const categorySlugs: string[] = [];
  let invalidCategory = false;
  for (const entry of toArray(input.category)) {
    const value = entry.trim().toLowerCase();
    if (!value) continue;
    if (SLUG.test(value)) {
      categorySlugs.push(value);
    } else {
      invalidCategory = true;
    }
  }
  if (invalidCategory) rejected.push('category');

  const countryCodes: string[] = [];
  let invalidCountry = false;
  for (const entry of toArray(input.country)) {
    const value = entry.trim();
    if (!value) continue;
    if (COUNTRY_CODE.test(value)) {
      countryCodes.push(value.toUpperCase());
    } else {
      invalidCountry = true;
    }
  }
  if (invalidCountry) rejected.push('country');

  let regionCode: string | undefined;
  const rawRegion = firstValue(input.region)?.trim().toLowerCase();
  if (rawRegion) {
    if (REGION_CODE.test(rawRegion)) {
      regionCode = rawRegion;
    } else {
      rejected.push('region');
    }
  }

  let providerSlug: string | undefined;
  const rawProvider = firstValue(input.provider)?.trim().toLowerCase();
  if (rawProvider) {
    if (SLUG.test(rawProvider) && rawProvider.length <= 80) {
      providerSlug = rawProvider;
    } else {
      rejected.push('provider');
    }
  }

  let currencyCode: string | undefined;
  const rawCurrency = firstValue(input.currency)?.trim();
  if (rawCurrency) {
    if (CURRENCY_CODE.test(rawCurrency)) {
      currencyCode = rawCurrency.toUpperCase();
    } else {
      rejected.push('currency');
    }
  }

  const amountMin = parseAmount(firstValue(input.min), 'min', rejected);
  const amountMax = parseAmount(firstValue(input.max), 'max', rejected);

  // Comparing amounts across currencies would be meaningless, so an amount filter
  // without an explicit currency is refused rather than guessed.
  let effectiveAmountMin = amountMin;
  let effectiveAmountMax = amountMax;
  if ((amountMin || amountMax) && !currencyCode) {
    rejected.push('currency');
    effectiveAmountMin = undefined;
    effectiveAmountMax = undefined;
  }

  if (
    effectiveAmountMin &&
    effectiveAmountMax &&
    Number(effectiveAmountMin) > Number(effectiveAmountMax)
  ) {
    rejected.push('min');
    effectiveAmountMin = undefined;
  }

  const closesFrom = parseDate(firstValue(input.closes_from), 'closes_from', rejected);
  const closesTo = parseDate(firstValue(input.closes_to), 'closes_to', rejected);

  let status: CatalogueStatus | undefined;
  const rawStatus = firstValue(input.status)?.trim();
  if (rawStatus) {
    if ((CATALOGUE_STATUSES as readonly string[]).includes(rawStatus)) {
      status = rawStatus as CatalogueStatus;
    } else {
      rejected.push('status');
    }
  }

  let sort: CatalogueSort = query ? 'relevance' : 'deadline';
  const rawSort = firstValue(input.sort)?.trim();
  if (rawSort) {
    if ((CATALOGUE_SORTS as readonly string[]).includes(rawSort)) {
      // Relevance is only meaningful with a search term.
      sort = rawSort === 'relevance' && !query ? 'deadline' : (rawSort as CatalogueSort);
    } else {
      rejected.push('sort');
    }
  }

  let page = 1;
  const rawPage = firstValue(input.page)?.trim();
  if (rawPage) {
    if (/^\d{1,4}$/.test(rawPage)) {
      const parsed = Number(rawPage);
      if (parsed >= 1 && parsed <= MAX_PAGE) {
        page = parsed;
      } else {
        rejected.push('page');
      }
    } else {
      rejected.push('page');
    }
  }

  return {
    values: {
      ...(query ? { query } : {}),
      fundingTypes,
      categorySlugs: unique(categorySlugs).slice(0, MAX_MULTI_VALUES),
      countryCodes: unique(countryCodes).slice(0, MAX_MULTI_VALUES),
      ...(regionCode ? { regionCode } : {}),
      applicantTypes,
      ...(models[0] ? { fundingModel: models[0] } : {}),
      ...(providerSlug ? { providerSlug } : {}),
      ...(currencyCode ? { currencyCode } : {}),
      ...(effectiveAmountMin ? { amountMin: effectiveAmountMin } : {}),
      ...(effectiveAmountMax ? { amountMax: effectiveAmountMax } : {}),
      ...(closesFrom ? { closesFrom } : {}),
      ...(closesTo ? { closesTo } : {}),
      ...(status ? { status } : {}),
      sort,
      page,
    },
    // A single invalid value can be reported by more than one rule; say it once.
    rejected: [...new Set(rejected)],
  };
}

/** An empty filter set, used when building links and defaults. */
export function emptyCatalogueSearch(): CatalogueSearch {
  return {
    fundingTypes: [],
    categorySlugs: [],
    countryCodes: [],
    applicantTypes: [],
    sort: 'deadline',
    page: 1,
  };
}

/**
 * Builds a canonical query string. Values are emitted in a fixed order and empty
 * filters are omitted, so the same filters always produce the same URL.
 */
export function toCatalogueQueryString(values: CatalogueSearch): string {
  const params = new URLSearchParams();
  if (values.query) params.set('q', values.query);
  for (const type of values.fundingTypes) params.append('type', type);
  for (const slug of values.categorySlugs) params.append('category', slug);
  for (const code of values.countryCodes) params.append('country', code);
  if (values.regionCode) params.set('region', values.regionCode);
  for (const applicant of values.applicantTypes) params.append('applicant', applicant);
  if (values.fundingModel) params.set('model', values.fundingModel);
  if (values.providerSlug) params.set('provider', values.providerSlug);
  if (values.currencyCode) params.set('currency', values.currencyCode);
  if (values.amountMin) params.set('min', values.amountMin);
  if (values.amountMax) params.set('max', values.amountMax);
  if (values.closesFrom) params.set('closes_from', values.closesFrom);
  if (values.closesTo) params.set('closes_to', values.closesTo);
  if (values.status) params.set('status', values.status);
  if (values.sort !== (values.query ? 'relevance' : 'deadline')) params.set('sort', values.sort);
  if (values.page > 1) params.set('page', String(values.page));
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Builds a catalogue URL from filters, optionally overriding some of them. */
export function catalogueHref(
  values: CatalogueSearch,
  overrides: Partial<CatalogueSearch> = {},
): string {
  const merged = { ...values, ...overrides };
  // Changing any filter invalidates the current page unless one was requested.
  if (!('page' in overrides)) merged.page = 1;
  return `/opportunities${toCatalogueQueryString(merged)}`;
}

export function hasActiveFilters(values: CatalogueSearch): boolean {
  return Boolean(
    values.query ||
    values.fundingTypes.length > 0 ||
    values.categorySlugs.length > 0 ||
    values.countryCodes.length > 0 ||
    values.regionCode ||
    values.applicantTypes.length > 0 ||
    values.fundingModel ||
    values.providerSlug ||
    values.currencyCode ||
    values.amountMin ||
    values.amountMax ||
    values.closesFrom ||
    values.closesTo ||
    values.status,
  );
}
