import { describe, expect, it } from 'vitest';
import { opportunityInputSchema, publishBlockers } from '@/modules/opportunities/validation';

const validInput = {
  slug: 'lagos-sme-growth-grant-2026',
  title: 'Lagos SME growth grant 2026',
  fundingType: 'grant',
  currencyCode: 'NGN',
  amountMin: 500000,
  amountMax: '2500000.50',
  geographicScope: 'national',
  countryCode: 'NG',
  applicantTypes: ['sme', 'startup'],
  officialUrl: 'https://example.gov.ng/grants/sme-growth',
  opensAt: '2026-01-10',
  closesAt: '2026-03-31',
};

describe('opportunityInputSchema', () => {
  it('normalises numeric amounts to decimal strings', () => {
    const parsed = opportunityInputSchema.parse(validInput);
    expect(parsed.amountMin).toBe('500000.00');
    expect(parsed.amountMax).toBe('2500000.50');
  });

  it('requires a currency when an amount is provided', () => {
    const { currencyCode: _currencyCode, ...withoutCurrency } = validInput;
    const result = opportunityInputSchema.safeParse(withoutCurrency);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes('currencyCode'))).toBe(true);
    }
  });

  it('rejects an inverted amount range', () => {
    const result = opportunityInputSchema.safeParse({
      ...validInput,
      amountMin: 900,
      amountMax: 100,
    });
    expect(result.success).toBe(false);
  });

  it('rejects a closing date before the opening date', () => {
    const result = opportunityInputSchema.safeParse({
      ...validInput,
      opensAt: '2026-06-01',
      closesAt: '2026-05-01',
    });
    expect(result.success).toBe(false);
  });

  it('requires a country for national opportunities', () => {
    const { countryCode: _countryCode, ...withoutCountry } = validInput;
    const result = opportunityInputSchema.safeParse(withoutCountry);
    expect(result.success).toBe(false);
  });

  it('rejects non-http application links', () => {
    const result = opportunityInputSchema.safeParse({
      ...validInput,
      officialUrl: 'javascript:alert(1)',
    });
    expect(result.success).toBe(false);
  });

  it('rejects malformed slugs', () => {
    const result = opportunityInputSchema.safeParse({ ...validInput, slug: 'Not A Slug' });
    expect(result.success).toBe(false);
  });

  it('rejects unknown applicant types', () => {
    const result = opportunityInputSchema.safeParse({
      ...validInput,
      applicantTypes: ['alien'],
    });
    expect(result.success).toBe(false);
  });
});

describe('publishBlockers', () => {
  const base = {
    title: 'Verified grant opportunity',
    officialUrl: 'https://example.org/apply',
    verificationStatus: 'verified',
    lastVerifiedAt: new Date('2026-01-01T00:00:00Z'),
    sourceId: '33333333-3333-4333-8333-333333333333',
  };

  it('allows publication when every governance condition is met', () => {
    expect(publishBlockers(base)).toEqual([]);
  });

  it('blocks unverified opportunities', () => {
    expect(publishBlockers({ ...base, verificationStatus: 'pending_review' })).toContain(
      'The opportunity must be verified before publication.',
    );
  });

  it('blocks opportunities without a verification date', () => {
    expect(publishBlockers({ ...base, lastVerifiedAt: null })).toContain(
      'Record when the source was last verified.',
    );
  });

  it('blocks opportunities without a source', () => {
    expect(publishBlockers({ ...base, sourceId: null })).toContain(
      'Every opportunity must reference a source for provenance.',
    );
  });

  it('blocks opportunities without an official link', () => {
    expect(publishBlockers({ ...base, officialUrl: 'ftp://example.org/file' })).toContain(
      'An official http(s) application URL is required.',
    );
  });
});
