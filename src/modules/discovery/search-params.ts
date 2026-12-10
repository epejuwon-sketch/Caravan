import { applicantType, fundingType } from '@/server/db/schema/enums';

export type SearchParamInput = Record<string, string | string[] | undefined>;

export type CatalogueSearch = {
  query?: string;
  fundingType?: (typeof fundingType.enumValues)[number];
  countryCode?: string;
  applicantType?: (typeof applicantType.enumValues)[number];
};

export type ParsedSearch = {
  values: CatalogueSearch;
  /** Filter keys that were supplied but rejected; surfaced so users are never silently misled. */
  rejected: string[];
};

const MAX_QUERY_LENGTH = 120;
const COUNTRY_CODE = /^[A-Za-z]{2}$/;

function firstValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * Parses untrusted URL search params into a typed filter object. Invalid values
 * are dropped and reported instead of being passed to the database.
 */
export function parseCatalogueSearchParams(input: SearchParamInput): ParsedSearch {
  const values: CatalogueSearch = {};
  const rejected: string[] = [];

  const rawQuery = firstValue(input.q)?.trim();
  if (rawQuery) {
    if (rawQuery.length <= MAX_QUERY_LENGTH) {
      values.query = rawQuery;
    } else {
      rejected.push('q');
    }
  }

  const rawType = firstValue(input.type)?.trim();
  if (rawType) {
    if ((fundingType.enumValues as readonly string[]).includes(rawType)) {
      values.fundingType = rawType as CatalogueSearch['fundingType'];
    } else {
      rejected.push('type');
    }
  }

  const rawCountry = firstValue(input.country)?.trim();
  if (rawCountry) {
    if (COUNTRY_CODE.test(rawCountry)) {
      values.countryCode = rawCountry.toUpperCase();
    } else {
      rejected.push('country');
    }
  }

  const rawApplicant = firstValue(input.applicant)?.trim();
  if (rawApplicant) {
    if ((applicantType.enumValues as readonly string[]).includes(rawApplicant)) {
      values.applicantType = rawApplicant as CatalogueSearch['applicantType'];
    } else {
      rejected.push('applicant');
    }
  }

  return { values, rejected };
}

/** Builds a canonical query string from filters, omitting empty values. */
export function toCatalogueQueryString(values: CatalogueSearch): string {
  const params = new URLSearchParams();
  if (values.query) params.set('q', values.query);
  if (values.fundingType) params.set('type', values.fundingType);
  if (values.countryCode) params.set('country', values.countryCode);
  if (values.applicantType) params.set('applicant', values.applicantType);
  const query = params.toString();
  return query ? `?${query}` : '';
}
