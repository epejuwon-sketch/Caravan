import { describe, expect, it } from 'vitest';
import {
  catalogueHref,
  emptyCatalogueSearch,
  hasActiveFilters,
  MAX_PAGE,
  parseCatalogueSearchParams,
  toCatalogueQueryString,
} from '@/modules/discovery/search-params';

describe('parseCatalogueSearchParams', () => {
  it('accepts a single-value filter set', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      q: '  solar grant ',
      type: 'grant',
      country: 'ng',
      applicant: 'sme',
      currency: 'ngn',
      sort: 'award_desc',
      page: '2',
    });

    expect(values.query).toBe('solar grant');
    expect(values.fundingTypes).toEqual(['grant']);
    expect(values.countryCodes).toEqual(['NG']);
    expect(values.applicantTypes).toEqual(['sme']);
    expect(values.currencyCode).toBe('NGN');
    expect(values.sort).toBe('award_desc');
    expect(values.page).toBe(2);
    expect(rejected).toEqual([]);
  });

  it('accepts repeated and comma-separated lists', () => {
    const { values } = parseCatalogueSearchParams({
      type: ['grant', 'loan'],
      applicant: 'sme,startup',
      country: ['NG', 'ke'],
    });

    expect(values.fundingTypes).toEqual(['grant', 'loan']);
    expect(values.applicantTypes).toEqual(['sme', 'startup']);
    expect(values.countryCodes).toEqual(['NG', 'KE']);
  });

  it('de-duplicates repeated values', () => {
    const { values } = parseCatalogueSearchParams({ type: ['grant', 'grant', 'grant'] });
    expect(values.fundingTypes).toEqual(['grant']);
  });

  it('drops unknown enum values instead of passing them to the database', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      type: 'bribe',
      applicant: 'alien',
      model: 'vibes',
      status: 'expired',
    });

    expect(values.fundingTypes).toEqual([]);
    expect(values.applicantTypes).toEqual([]);
    expect(values.fundingModel).toBeUndefined();
    expect(values.status).toBeUndefined();
    expect(rejected).toEqual(expect.arrayContaining(['type', 'applicant', 'model', 'status']));
  });

  it('keeps the valid entries of a partly invalid list', () => {
    const { values, rejected } = parseCatalogueSearchParams({ type: ['grant', 'bribe'] });
    expect(values.fundingTypes).toEqual(['grant']);
    expect(rejected).toContain('type');
  });

  it('rejects malformed country codes', () => {
    const { values, rejected } = parseCatalogueSearchParams({ country: 'NGA' });
    expect(values.countryCodes).toEqual([]);
    expect(rejected).toContain('country');
  });

  it('rejects malformed currency, region and slug values', () => {
    const { rejected } = parseCatalogueSearchParams({
      currency: 'NAIRA',
      region: 'North Africa!',
      category: 'Not A Slug',
      provider: 'UPPER CASE',
    });

    expect(rejected).toEqual(
      expect.arrayContaining(['currency', 'region', 'category', 'provider']),
    );
  });

  it('rejects over-long search terms', () => {
    const { values, rejected } = parseCatalogueSearchParams({ q: 'a'.repeat(121) });
    expect(values.query).toBeUndefined();
    expect(rejected).toContain('q');
  });

  it('caps the number of values in a list', () => {
    const { values } = parseCatalogueSearchParams({
      type: ['grant', 'loan', 'equity', 'prize', 'scholarship', 'fellowship', 'accelerator'],
    });
    expect(values.fundingTypes.length).toBeLessThanOrEqual(10);
  });

  it('refuses an amount filter without a currency', () => {
    const { values, rejected } = parseCatalogueSearchParams({ min: '100000', max: '500000' });
    expect(values.amountMin).toBeUndefined();
    expect(values.amountMax).toBeUndefined();
    expect(rejected).toContain('currency');
  });

  it('accepts amount filters with a currency and normalises separators', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      currency: 'NGN',
      min: '1,500,000',
      max: '9000000.50',
    });
    expect(values.amountMin).toBe('1500000');
    expect(values.amountMax).toBe('9000000.50');
    expect(rejected).toEqual([]);
  });

  it('rejects a negative or malformed amount', () => {
    expect(parseCatalogueSearchParams({ currency: 'NGN', min: '-5' }).rejected).toContain('min');
    expect(parseCatalogueSearchParams({ currency: 'NGN', max: 'ten' }).rejected).toContain('max');
  });

  it('drops a minimum larger than the maximum', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      currency: 'NGN',
      min: '900',
      max: '100',
    });
    expect(values.amountMin).toBeUndefined();
    expect(values.amountMax).toBe('100');
    expect(rejected).toContain('min');
  });

  it('validates ISO dates', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      closes_from: '2026-02-31',
      closes_to: '30-06-2026',
    });
    expect(values.closesFrom).toBeUndefined();
    expect(values.closesTo).toBeUndefined();
    expect(rejected).toEqual(expect.arrayContaining(['closes_from', 'closes_to']));
  });

  it('accepts valid ISO dates', () => {
    const { values } = parseCatalogueSearchParams({
      closes_from: '2026-06-01',
      closes_to: '2026-06-30',
    });
    expect(values.closesFrom).toBe('2026-06-01');
    expect(values.closesTo).toBe('2026-06-30');
  });

  it('defaults the sort to relevance with a query and to deadline without one', () => {
    expect(parseCatalogueSearchParams({ q: 'health' }).values.sort).toBe('relevance');
    expect(parseCatalogueSearchParams({}).values.sort).toBe('deadline');
  });

  it('falls back to deadline when relevance is requested without a query', () => {
    expect(parseCatalogueSearchParams({ sort: 'relevance' }).values.sort).toBe('deadline');
  });

  it('validates the page number', () => {
    expect(parseCatalogueSearchParams({ page: '3' }).values.page).toBe(3);
    expect(parseCatalogueSearchParams({ page: '0' }).rejected).toContain('page');
    expect(parseCatalogueSearchParams({ page: 'abc' }).rejected).toContain('page');
    expect(parseCatalogueSearchParams({ page: String(MAX_PAGE + 1) }).rejected).toContain('page');
  });

  it('ignores empty strings and unrelated params', () => {
    const { values, rejected } = parseCatalogueSearchParams({
      q: '   ',
      type: '',
      country: '',
      utm_source: 'newsletter',
    });
    expect(values.query).toBeUndefined();
    expect(values.fundingTypes).toEqual([]);
    expect(values.countryCodes).toEqual([]);
    expect(rejected).toEqual([]);
  });
});

describe('toCatalogueQueryString', () => {
  it('serialises filters in a stable order', () => {
    const { values } = parseCatalogueSearchParams({
      q: 'health',
      type: 'grant',
      category: 'health',
      country: 'NG',
      applicant: 'ngo',
      currency: 'NGN',
      min: '1000',
      sort: 'award_desc',
      page: '2',
    });

    expect(toCatalogueQueryString(values)).toBe(
      '?q=health&type=grant&category=health&country=NG&applicant=ngo&currency=NGN&min=1000&sort=award_desc&page=2',
    );
  });

  it('omits defaults so the same filters always produce the same URL', () => {
    const { values } = parseCatalogueSearchParams({ q: 'health', sort: 'relevance', page: '1' });
    expect(toCatalogueQueryString(values)).toBe('?q=health');
  });

  it('returns an empty string when there are no filters', () => {
    expect(toCatalogueQueryString(emptyCatalogueSearch())).toBe('');
  });

  it('round-trips through the parser', () => {
    const first = parseCatalogueSearchParams({
      q: 'solar',
      type: ['grant', 'loan'],
      country: 'NG',
      status: 'open',
      page: '4',
    });
    const query = toCatalogueQueryString(first.values);
    // Next.js hands repeated params to a page as arrays, so group them the same way.
    const grouped: Record<string, string | string[]> = {};
    for (const [key, value] of new URLSearchParams(query.slice(1))) {
      const existing = grouped[key];
      grouped[key] = existing === undefined ? value : [...[existing].flat(), value];
    }
    const second = parseCatalogueSearchParams(grouped);
    expect(second.values).toEqual(first.values);
  });
});

describe('catalogueHref', () => {
  it('builds a filter link and resets the page', () => {
    const { values } = parseCatalogueSearchParams({ page: '3', country: 'NG' });
    expect(catalogueHref(values, { fundingTypes: ['grant'] })).toBe(
      '/opportunities?type=grant&country=NG',
    );
  });

  it('keeps an explicitly requested page', () => {
    const { values } = parseCatalogueSearchParams({ country: 'NG' });
    expect(catalogueHref(values, { page: 2 })).toBe('/opportunities?country=NG&page=2');
  });

  it('removes a filter when the override clears it', () => {
    const { values } = parseCatalogueSearchParams({ country: 'NG', type: 'grant' });
    expect(catalogueHref(values, { countryCodes: [] })).toBe('/opportunities?type=grant');
  });
});

describe('hasActiveFilters', () => {
  it('is false for an empty search and true for any filter', () => {
    expect(hasActiveFilters(emptyCatalogueSearch())).toBe(false);
    expect(hasActiveFilters(parseCatalogueSearchParams({ q: 'x' }).values)).toBe(true);
    expect(hasActiveFilters(parseCatalogueSearchParams({ country: 'NG' }).values)).toBe(true);
    expect(hasActiveFilters(parseCatalogueSearchParams({ min: '1', currency: 'NGN' }).values)).toBe(
      true,
    );
    expect(hasActiveFilters(parseCatalogueSearchParams({ page: '2' }).values)).toBe(false);
  });
});
