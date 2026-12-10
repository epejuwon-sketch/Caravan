import { describe, expect, it } from 'vitest';
import {
  eligibilityRequirementSchema,
  eligibilityRequirementsSchema,
  isValidTimezone,
  opportunityInputSchema,
} from '@/modules/opportunities/validation';

const base = {
  slug: 'lagos-sme-growth-grant-2026',
  title: 'Lagos SME growth grant 2026',
  fundingType: 'grant',
  currencyCode: 'NGN',
  geographicScope: 'national',
  countryCode: 'NG',
  applicantTypes: ['sme'],
  officialUrl: 'https://example.gov.ng/grants/sme-growth',
};

function issuesFor(input: Record<string, unknown>): string[] {
  const result = opportunityInputSchema.safeParse({ ...base, ...input });
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

describe('financial structure validation', () => {
  it('accepts a fixed award amount without a range', () => {
    const result = opportunityInputSchema.safeParse({ ...base, amountFixed: '1500000' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.amountFixed).toBe('1500000.00');
  });

  it('refuses a fixed amount combined with a range', () => {
    const result = opportunityInputSchema.safeParse({
      ...base,
      amountFixed: '1500000',
      amountMin: '100',
    });
    expect(result.success).toBe(false);
  });

  it('requires a currency for a fixed amount', () => {
    const { currencyCode: _currencyCode, ...withoutCurrency } = base;
    const result = opportunityInputSchema.safeParse({ ...withoutCurrency, amountFixed: '500' });
    expect(result.success).toBe(false);
  });

  it('rejects a zero fixed amount', () => {
    expect(issuesFor({ amountFixed: '0' })).toContain('amountFixed');
  });

  it('keeps percentages within 0 and 100', () => {
    expect(issuesFor({ equityPercent: '150' })).toContain('equityPercent');
    expect(issuesFor({ loanInterestRatePercent: '-5' })).toContain('loanInterestRatePercent');
    expect(issuesFor({ equityPercent: '12.5' })).toEqual([]);
  });

  it('requires a currency for the programme budget', () => {
    expect(issuesFor({ programmeBudgetAmount: '90000000' })).toContain(
      'programmeBudgetCurrencyCode',
    );
    expect(
      issuesFor({ programmeBudgetAmount: '90000000', programmeBudgetCurrencyCode: 'NGN' }),
    ).toEqual([]);
  });

  it('rejects fractional award counts and non-positive durations', () => {
    expect(issuesFor({ awardsAvailable: '2.5' })).toContain('awardsAvailable');
    expect(issuesFor({ fundingDurationMonths: '0' })).toContain('fundingDurationMonths');
  });

  it('defaults certainty and confidence to unknown rather than guessing', () => {
    const result = opportunityInputSchema.safeParse(base);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.fundingCertainty).toBe('unknown');
      expect(result.data.dataConfidence).toBe('unknown');
      expect(result.data.fundingModel).toBeUndefined();
    }
  });

  it('accepts a funding model and certainty when the provider states them', () => {
    const result = opportunityInputSchema.safeParse({
      ...base,
      fundingModel: 'repayable_loan',
      fundingCertainty: 'confirmed',
    });
    expect(result.success).toBe(true);
  });
});

describe('deadline timezones', () => {
  it('accepts IANA names and rejects invented ones', () => {
    expect(isValidTimezone('Africa/Lagos')).toBe(true);
    expect(isValidTimezone('Europe/London')).toBe(true);
    expect(isValidTimezone('West Africa Time')).toBe(false);
    expect(issuesFor({ closesAt: '2030-01-01', deadlineTimezone: 'Africa/Lagos' })).toEqual([]);
    expect(issuesFor({ closesAt: '2030-01-01', deadlineTimezone: 'Lagos' })).toContain(
      'deadlineTimezone',
    );
  });

  it('refuses a timezone without a closing date', () => {
    expect(issuesFor({ deadlineTimezone: 'Africa/Lagos' })).toContain('deadlineTimezone');
  });
});

describe('geography validation', () => {
  it('requires a country for national opportunities', () => {
    expect(issuesFor({ countryCode: '' })).toContain('countryCode');
  });

  it('requires a region for regional opportunities', () => {
    expect(issuesFor({ geographicScope: 'regional' })).toContain('regionCode');
    expect(issuesFor({ geographicScope: 'regional', regionCode: 'africa' })).toEqual([]);
  });

  it('accepts multiple applicant types', () => {
    const result = opportunityInputSchema.safeParse({
      ...base,
      applicantTypes: ['student', 'researcher', 'startup', 'sme', 'nonprofit', 'hospital'],
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.applicantTypes).toHaveLength(6);
  });

  it('rejects applicant types that are not in the vocabulary', () => {
    expect(issuesFor({ applicantTypes: ['alien'] })).toContain('applicantTypes.0');
  });
});

describe('eligibility requirements', () => {
  const requirement = {
    kind: 'geography',
    label: 'Registered in Nigeria',
    description: 'The applicant must be registered in Nigeria.',
    isMandatory: true,
    structured: { countryCodes: ['NG'] },
  };

  it('accepts a well-formed requirement with structured values', () => {
    const result = eligibilityRequirementSchema.safeParse(requirement);
    expect(result.success).toBe(true);
  });

  it('rejects an exclusion that is also mandatory', () => {
    const result = eligibilityRequirementSchema.safeParse({
      kind: 'exclusion',
      label: 'No double funding',
      isExclusion: true,
      isMandatory: true,
    });
    expect(result.success).toBe(false);
  });

  it('requires exclusion rules to be marked as exclusions', () => {
    const result = eligibilityRequirementSchema.safeParse({
      kind: 'exclusion',
      label: 'No double funding',
      isExclusion: false,
    });
    expect(result.success).toBe(false);
  });

  it('rejects structured keys the matching engine does not understand', () => {
    const result = eligibilityRequirementSchema.safeParse({
      ...requirement,
      structured: { minAge: 18 },
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes('minAge'))).toBe(true);
    }
  });

  it('rejects non-numeric numeric fields', () => {
    const result = eligibilityRequirementSchema.safeParse({
      kind: 'applicant_age',
      label: 'Applicants must be adults',
      structured: { minAge: 'eighteen' },
    });
    expect(result.success).toBe(false);
  });

  it('rejects lists that are not made of text', () => {
    const result = eligibilityRequirementSchema.safeParse({
      ...requirement,
      structured: { countryCodes: [1, 2] },
    });
    expect(result.success).toBe(false);
  });

  it('rejects an empty label and caps the number of requirements', () => {
    expect(eligibilityRequirementSchema.safeParse({ kind: 'other', label: 'ab' }).success).toBe(
      false,
    );

    const many = Array.from({ length: 51 }, (_, index) => ({
      kind: 'other' as const,
      label: `Requirement ${index}`,
    }));
    expect(eligibilityRequirementsSchema.safeParse(many).success).toBe(false);
  });

  it('accepts optional and required conditions in one list', () => {
    const result = eligibilityRequirementsSchema.safeParse([
      { kind: 'revenue', label: 'Revenue under ₦100m', structured: { maxAmount: '100000000' } },
      { kind: 'business_stage', label: 'Beyond idea stage', isMandatory: false },
      {
        kind: 'required_document',
        label: 'Audited accounts',
        structured: { documents: ['Audited accounts'] },
      },
    ]);
    expect(result.success).toBe(true);
  });
});
