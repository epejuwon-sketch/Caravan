import { describe, expect, it } from 'vitest';
import {
  isIndividualApplicantType,
  profileFieldErrors,
  profileInputSchema,
} from '@/modules/profiles/validation';

function values(overrides: Record<string, string | undefined> = {}) {
  return {
    applicantType: 'sme',
    countryCode: 'ng',
    registrationStatus: 'registered',
    matchingEnabled: 'on',
    ...overrides,
  };
}

describe('profileInputSchema', () => {
  it('normalises a country code to upper case', () => {
    const parsed = profileInputSchema.parse(values());
    expect(parsed.countryCode).toBe('NG');
  });

  it('rejects an unknown applicant type', () => {
    const result = profileInputSchema.safeParse(values({ applicantType: 'alien' }));
    expect(result.success).toBe(false);
  });

  it('turns a comma separated list into a trimmed array', () => {
    const parsed = profileInputSchema.parse(
      values({ sectors: ' Agriculture , , Renewable energy ' }),
    );
    expect(parsed.sectors).toEqual(['Agriculture', 'Renewable energy']);
  });

  it('rejects more list entries than allowed', () => {
    const many = Array.from({ length: 9 }, (_, index) => `sector-${index}`).join(',');
    const result = profileInputSchema.safeParse(values({ sectors: many }));
    expect(result.success).toBe(false);
  });

  it('requires the revenue amount and currency together', () => {
    const amountOnly = profileInputSchema.safeParse(values({ annualRevenueAmount: '5000000' }));
    const currencyOnly = profileInputSchema.safeParse(values({ annualRevenueCurrencyCode: 'NGN' }));
    expect(amountOnly.success).toBe(false);
    expect(currencyOnly.success).toBe(false);
  });

  it('accepts a paired revenue amount and currency', () => {
    const parsed = profileInputSchema.parse(
      values({ annualRevenueAmount: '5000000', annualRevenueCurrencyCode: 'ngn' }),
    );
    expect(parsed.annualRevenueAmount).toBe('5000000');
    expect(parsed.annualRevenueCurrencyCode).toBe('NGN');
  });

  it('rejects a malformed amount', () => {
    const result = profileInputSchema.safeParse(
      values({ annualRevenueAmount: '5,000,000', annualRevenueCurrencyCode: 'NGN' }),
    );
    expect(result.success).toBe(false);
  });

  it('only allows an age for individual applicants', () => {
    const company = profileInputSchema.safeParse(values({ ageYears: '34' }));
    const person = profileInputSchema.safeParse(
      values({ applicantType: 'individual', ageYears: '34' }),
    );
    expect(company.success).toBe(false);
    expect(person.success).toBe(true);
  });

  it('rejects financial matching without revenue', () => {
    const result = profileInputSchema.safeParse(values({ useFinancialsForMatching: 'on' }));
    expect(result.success).toBe(false);
  });

  it('treats an absent checkbox as false', () => {
    const parsed = profileInputSchema.parse(values({ matchingEnabled: undefined }));
    expect(parsed.matchingEnabled).toBe(false);
    expect(parsed.useFinancialsForMatching).toBe(false);
  });

  it('bounds the funding purpose length', () => {
    const result = profileInputSchema.safeParse(values({ fundingPurpose: 'x'.repeat(601) }));
    expect(result.success).toBe(false);
  });

  it('reports errors against their field', () => {
    const result = profileInputSchema.safeParse(values({ countryCode: 'N' }));
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = profileFieldErrors(result.error);
      expect(errors.countryCode?.[0]).toContain('Choose a country');
    }
  });
});

describe('isIndividualApplicantType', () => {
  it('distinguishes people from entities', () => {
    expect(isIndividualApplicantType('individual')).toBe(true);
    expect(isIndividualApplicantType('student')).toBe(true);
    expect(isIndividualApplicantType('sme')).toBe(false);
    expect(isIndividualApplicantType('ngo')).toBe(false);
  });
});
