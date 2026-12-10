import { describe, expect, it } from 'vitest';
import {
  parseCatalogueSearchParams,
  toCatalogueQueryString,
} from '@/modules/discovery/search-params';

describe('parseCatalogueSearchParams', () => {
  it('accepts valid filters', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      q: '  solar grant ',
      type: 'grant',
      country: 'ng',
      applicant: 'sme',
    });

    expect(values).toEqual({
      query: 'solar grant',
      fundingType: 'grant',
      countryCode: 'NG',
      applicantType: 'sme',
    });
    expect(rejected).toEqual([]);
  });

  it('drops unknown enum values instead of passing them to the database', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      type: 'bribe',
      applicant: 'alien',
    });

    expect(values).toEqual({});
    expect(rejected).toEqual(['type', 'applicant']);
  });

  it('rejects malformed country codes', () => {
    const { values, rejected } = parseCatalogueSearchParams({ country: 'NGA' });
    expect(values.countryCode).toBeUndefined();
    expect(rejected).toContain('country');
  });

  it('rejects over-long search terms', () => {
    const { values, rejected } = parseCatalogueSearchParams({ q: 'a'.repeat(121) });
    expect(values.query).toBeUndefined();
    expect(rejected).toContain('q');
  });

  it('uses the first value when a param is repeated', () => {
    const { values } = parseCatalogueSearchParams({ type: ['grant', 'loan'] });
    expect(values.fundingType).toBe('grant');
  });

  it('ignores empty strings', () => {
    const { values, rejected } = parseCatalogueSearchParams({ q: '   ', type: '', country: '' });
    expect(values).toEqual({});
    expect(rejected).toEqual([]);
  });

  it('ignores unrelated params', () => {
    const { values, rejected } = parseCatalogueSearchParams({ page: '3', utm_source: 'x' });
    expect(values).toEqual({});
    expect(rejected).toEqual([]);
  });
});

describe('toCatalogueQueryString', () => {
  it('serialises filters in a stable order', () => {
    expect(
      toCatalogueQueryString({
        query: 'health',
        fundingType: 'grant',
        countryCode: 'NG',
        applicantType: 'ngo',
      }),
    ).toBe('?q=health&type=grant&country=NG&applicant=ngo');
  });

  it('returns an empty string when there are no filters', () => {
    expect(toCatalogueQueryString({})).toBe('');
  });
});
