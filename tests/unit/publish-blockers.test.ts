import { describe, expect, it } from 'vitest';
import { publishBlockers } from '@/modules/opportunities/validation';

const base = {
  title: 'Verified grant opportunity',
  officialUrl: 'https://example.org/apply',
  verificationStatus: 'verified',
  lastVerifiedAt: new Date('2026-01-01T00:00:00Z'),
  sourceId: '33333333-3333-4333-8333-333333333333',
};

const detailed = {
  ...base,
  summary: 'A verified grant for small businesses in Nigeria.',
  applicantTypes: ['sme'],
  eligibilityRequirementCount: 0,
  closesAt: new Date('2030-01-01T00:00:00Z'),
  currencyCode: 'NGN',
  amountMin: '500000.00',
  amountMax: null,
  amountFixed: null,
  now: new Date('2026-06-01T00:00:00Z'),
};

describe('publishBlockers governance checks', () => {
  it('passes when verification and provenance are in place', () => {
    expect(publishBlockers(detailed)).toEqual([]);
  });

  it('blocks records without a summary', () => {
    expect(publishBlockers({ ...detailed, summary: null })).toContain(
      'Add a public summary of at least 20 characters.',
    );
    expect(publishBlockers({ ...detailed, summary: 'Too short' })).toContain(
      'Add a public summary of at least 20 characters.',
    );
  });

  it('blocks records that never say who is eligible', () => {
    expect(
      publishBlockers({ ...detailed, applicantTypes: [], eligibilityRequirementCount: 0 }),
    ).toContain('State who is eligible: add applicant types or eligibility requirements.');
  });

  it('accepts eligibility requirements in place of applicant types', () => {
    expect(
      publishBlockers({ ...detailed, applicantTypes: [], eligibilityRequirementCount: 2 }),
    ).toEqual([]);
  });

  it('blocks a deadline that has already passed', () => {
    expect(publishBlockers({ ...detailed, closesAt: new Date('2025-01-01T00:00:00Z') })).toContain(
      'The deadline has passed; extend it or withdraw the opportunity.',
    );
  });

  it('blocks amounts without a currency', () => {
    expect(publishBlockers({ ...detailed, currencyCode: null })).toContain(
      'A currency is required when an amount is recorded.',
    );
  });

  it('blocks a fixed amount combined with a range', () => {
    expect(publishBlockers({ ...detailed, amountFixed: '1000.00' })).toContain(
      'Use either a fixed award amount or a range, not both.',
    );
  });

  it('does not invent blockers when no record details are supplied', () => {
    expect(publishBlockers(base)).toEqual([]);
  });
});
