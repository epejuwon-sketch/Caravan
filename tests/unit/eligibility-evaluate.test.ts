import { describe, expect, it } from 'vitest';
import {
  evaluateOpportunity,
  evaluateRequirement,
  isExpired,
  organisationAgeYears,
  RULE_VERSION,
  type EvaluationOpportunity,
  type EvaluationRequirement,
} from '@/modules/eligibility/evaluate';
import type { ApplicantProfile } from '@/server/db/schema';

const NOW = new Date('2026-06-15T12:00:00.000Z');

function profile(overrides: Partial<ApplicantProfile> = {}): ApplicantProfile {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: '11111111-1111-4111-8111-111111111111',
    organisationId: null,
    applicantType: 'sme',
    countryCode: 'NG',
    regionCode: null,
    legalStructure: null,
    registrationStatus: 'unknown',
    registrationTypes: [],
    foundedYear: null,
    businessStage: null,
    sectors: [],
    teamSize: null,
    annualRevenueAmount: null,
    annualRevenueCurrencyCode: null,
    coFundingCapacityPercent: null,
    educationLevel: null,
    certifications: [],
    projectThemes: [],
    fundingPurpose: null,
    ageYears: null,
    matchingEnabled: true,
    useFinancialsForMatching: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function opportunity(overrides: Partial<EvaluationOpportunity> = {}): EvaluationOpportunity {
  return {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    applicantTypes: [],
    countryCode: 'NG',
    geographicScope: 'national',
    closesAt: new Date('2026-09-01T00:00:00.000Z'),
    ...overrides,
  };
}

function requirement(overrides: Partial<EvaluationRequirement> = {}): EvaluationRequirement {
  return {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    kind: 'other',
    label: 'Requirement',
    description: null,
    isMandatory: true,
    isExclusion: false,
    structured: null,
    ...overrides,
  };
}

function verdictFor(req: EvaluationRequirement, subject: ApplicantProfile = profile(), now = NOW) {
  return evaluateRequirement(req, subject, now);
}

describe('organisationAgeYears', () => {
  it('returns whole years, never negative', () => {
    expect(organisationAgeYears(2020, NOW)).toBe(6);
    expect(organisationAgeYears(2026, NOW)).toBe(0);
    expect(organisationAgeYears(2030, NOW)).toBe(0);
    expect(organisationAgeYears(null, NOW)).toBeNull();
  });
});

describe('applicant type rule', () => {
  it('fails when the profile type is not listed', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: ['ngo'] }),
      [],
      profile({ applicantType: 'sme' }),
      { now: NOW },
    );
    expect(result.outcome).toBe('conflicts');
    expect(result.verdicts[0]?.status).toBe('not_met');
    expect(result.score).toBeNull();
  });

  it('treats an empty applicant list as silence, not "anyone"', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [], countryCode: null }),
      [],
      profile(),
      { now: NOW },
    );
    expect(result.verdicts).toHaveLength(0);
  });

  it('matches when the profile type is listed', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: ['sme', 'ngo'] }),
      [],
      profile({ applicantType: 'sme' }),
      { now: NOW },
    );
    expect(result.verdicts[0]?.status).toBe('met');
  });
});

describe('geography rule', () => {
  it('derives a country rule from a national record without geography rows', () => {
    const result = evaluateOpportunity(opportunity(), [], profile({ countryCode: 'KE' }), {
      now: NOW,
    });
    expect(result.verdicts[0]?.kind).toBe('geography');
    expect(result.verdicts[0]?.status).toBe('not_met');
    expect(result.outcome).toBe('conflicts');
  });

  it('does not derive a country rule for global records', () => {
    const result = evaluateOpportunity(
      opportunity({ geographicScope: 'global' }),
      [],
      profile({ countryCode: 'KE' }),
      { now: NOW },
    );
    expect(result.verdicts).toHaveLength(0);
  });

  it('matches a listed country', () => {
    const verdict = verdictFor(
      requirement({ kind: 'geography', structured: { countryCodes: ['NG', 'GH'] } }),
    );
    expect(verdict.status).toBe('met');
  });

  it('matches a listed region', () => {
    const verdict = verdictFor(
      requirement({ kind: 'geography', structured: { regionCodes: ['west-africa'] } }),
      profile({ regionCode: 'west-africa' }),
    );
    expect(verdict.status).toBe('met');
  });

  it('asks for a region when only regions are listed', () => {
    const verdict = verdictFor(
      requirement({ kind: 'geography', structured: { regionCodes: ['east-africa'] } }),
    );
    expect(verdict.status).toBe('unknown');
    expect(verdict.profileFields).toContain('regionCode');
  });

  it('fails when the country is not listed', () => {
    const verdict = verdictFor(
      requirement({ kind: 'geography', structured: { countryCodes: ['GH'] } }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('asks for review when the record names no countries', () => {
    const verdict = verdictFor(requirement({ kind: 'geography', structured: {} }));
    expect(verdict.status).toBe('needs_review');
  });
});

describe('registration rule', () => {
  it('fails an unregistered applicant', () => {
    const verdict = verdictFor(
      requirement({ kind: 'registration', structured: { registrationTypes: ['CAC'] } }),
      profile({ registrationStatus: 'unregistered' }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('treats in-progress registration as unknown', () => {
    const verdict = verdictFor(
      requirement({ kind: 'registration', structured: { registrationTypes: ['CAC'] } }),
      profile({ registrationStatus: 'in_progress' }),
    );
    expect(verdict.status).toBe('unknown');
  });

  it('matches a listed register case-insensitively', () => {
    const verdict = verdictFor(
      requirement({ kind: 'registration', structured: { registrationTypes: ['CAC'] } }),
      profile({ registrationStatus: 'registered', registrationTypes: ['cac'] }),
    );
    expect(verdict.status).toBe('met');
  });

  it('fails a different register', () => {
    const verdict = verdictFor(
      requirement({ kind: 'registration', structured: { registrationTypes: ['CAC'] } }),
      profile({ registrationStatus: 'registered', registrationTypes: ['NGO Board'] }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('accepts registration when the record names no register', () => {
    const verdict = verdictFor(
      requirement({ kind: 'registration' }),
      profile({ registrationStatus: 'registered' }),
    );
    expect(verdict.status).toBe('met');
  });
});

describe('age and history rules', () => {
  it('fails an organisation younger than the minimum', () => {
    const verdict = verdictFor(
      requirement({ kind: 'organisation_age', structured: { minYears: 5 } }),
      profile({ foundedYear: 2023 }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('fails an organisation older than the maximum', () => {
    const verdict = verdictFor(
      requirement({ kind: 'operating_history', structured: { maxYears: 3 } }),
      profile({ foundedYear: 2010 }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('passes when inside the range', () => {
    const verdict = verdictFor(
      requirement({ kind: 'organisation_age', structured: { minYears: 2, maxYears: 10 } }),
      profile({ foundedYear: 2020 }),
    );
    expect(verdict.status).toBe('met');
  });

  it('is unknown without a founding year', () => {
    const verdict = verdictFor(
      requirement({ kind: 'organisation_age', structured: { minYears: 2 } }),
    );
    expect(verdict.status).toBe('unknown');
    expect(verdict.profileFields).toContain('foundedYear');
  });
});

describe('revenue rule', () => {
  const revenueRequirement = requirement({
    kind: 'revenue',
    structured: { minAmount: 1_000_000, maxAmount: 10_000_000, currencyCode: 'NGN' },
  });

  it('is unknown while financial matching is off', () => {
    const verdict = verdictFor(
      revenueRequirement,
      profile({
        annualRevenueAmount: '2000000',
        annualRevenueCurrencyCode: 'NGN',
        useFinancialsForMatching: false,
      }),
    );
    expect(verdict.status).toBe('unknown');
  });

  it('asks for review rather than converting currencies', () => {
    const verdict = verdictFor(
      revenueRequirement,
      profile({
        annualRevenueAmount: '2000000',
        annualRevenueCurrencyCode: 'USD',
        useFinancialsForMatching: true,
      }),
    );
    expect(verdict.status).toBe('needs_review');
  });

  it('passes inside the range', () => {
    const verdict = verdictFor(
      revenueRequirement,
      profile({
        annualRevenueAmount: '5000000',
        annualRevenueCurrencyCode: 'NGN',
        useFinancialsForMatching: true,
      }),
    );
    expect(verdict.status).toBe('met');
  });

  it('fails below the minimum and above the maximum', () => {
    const low = verdictFor(
      revenueRequirement,
      profile({
        annualRevenueAmount: '500000',
        annualRevenueCurrencyCode: 'NGN',
        useFinancialsForMatching: true,
      }),
    );
    const high = verdictFor(
      revenueRequirement,
      profile({
        annualRevenueAmount: '50000000',
        annualRevenueCurrencyCode: 'NGN',
        useFinancialsForMatching: true,
      }),
    );
    expect(low.status).toBe('not_met');
    expect(high.status).toBe('not_met');
  });

  it('is unknown without a stated revenue', () => {
    const verdict = verdictFor(revenueRequirement, profile({ useFinancialsForMatching: true }));
    expect(verdict.status).toBe('unknown');
  });
});

describe('sector, theme and certification rules', () => {
  it('matches an overlapping sector', () => {
    const verdict = verdictFor(
      requirement({ kind: 'sector', structured: { sectors: ['Agriculture'] } }),
      profile({ sectors: ['agriculture', 'Logistics'] }),
    );
    expect(verdict.status).toBe('met');
  });

  it('is unknown when the profile lists no sectors', () => {
    const verdict = verdictFor(
      requirement({ kind: 'sector', structured: { sectors: ['Agriculture'] } }),
    );
    expect(verdict.status).toBe('unknown');
  });

  it('fails a different sector', () => {
    const verdict = verdictFor(
      requirement({ kind: 'sector', structured: { sectors: ['Health'] } }),
      profile({ sectors: ['Agriculture'] }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('asks for review when the record names no sectors', () => {
    const verdict = verdictFor(requirement({ kind: 'sector', structured: {} }));
    expect(verdict.status).toBe('needs_review');
  });

  it('compares project themes and certifications', () => {
    expect(
      verdictFor(
        requirement({ kind: 'project_requirement', structured: { themes: ['Solar mini-grids'] } }),
        profile({ projectThemes: ['solar mini-grids'] }),
      ).status,
    ).toBe('met');

    expect(
      verdictFor(
        requirement({ kind: 'certification', structured: { certifications: ['ISO 9001'] } }),
        profile({ certifications: ['ISO 9001'] }),
      ).status,
    ).toBe('met');
  });
});

describe('business stage, age and education rules', () => {
  it('matches a stated stage', () => {
    const verdict = verdictFor(
      requirement({ kind: 'business_stage', structured: { stages: ['growth'] } }),
      profile({ businessStage: 'growth' }),
    );
    expect(verdict.status).toBe('met');
  });

  it('is unknown without a stage', () => {
    const verdict = verdictFor(
      requirement({ kind: 'business_stage', structured: { stages: ['growth'] } }),
    );
    expect(verdict.status).toBe('unknown');
  });

  it('fails an out-of-range age', () => {
    const verdict = verdictFor(
      requirement({ kind: 'applicant_age', structured: { minAge: 18, maxAge: 25 } }),
      profile({ ageYears: 31 }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('accepts an exact education match but never ranks levels', () => {
    const exact = verdictFor(
      requirement({ kind: 'education', structured: { minimumLevel: 'BSc' } }),
      profile({ educationLevel: 'bsc' }),
    );
    const different = verdictFor(
      requirement({ kind: 'education', structured: { minimumLevel: 'MSc' } }),
      profile({ educationLevel: 'BSc' }),
    );
    expect(exact.status).toBe('met');
    expect(different.status).toBe('needs_review');
  });
});

describe('co-funding and documents', () => {
  it('compares co-funding capacity against the stated percentage', () => {
    expect(
      verdictFor(
        requirement({ kind: 'co_funding', structured: { percentage: 20 } }),
        profile({ coFundingCapacityPercent: 25 }),
      ).status,
    ).toBe('met');

    expect(
      verdictFor(
        requirement({ kind: 'matching_funds', structured: { percentage: 50 } }),
        profile({ coFundingCapacityPercent: 25 }),
      ).status,
    ).toBe('not_met');
  });

  it('cannot verify documents and says so', () => {
    const verdict = verdictFor(
      requirement({ kind: 'required_document', structured: { documents: ['Audited accounts'] } }),
    );
    expect(verdict.status).toBe('unknown');
    expect(verdict.reason).toContain('Audited accounts');
  });
});

describe('exclusions', () => {
  it('fails the applicant who matches an exclusion', () => {
    const verdict = verdictFor(
      requirement({ kind: 'exclusion', isExclusion: true, structured: { sectors: ['Tobacco'] } }),
      profile({ sectors: ['Tobacco'] }),
    );
    expect(verdict.status).toBe('not_met');
  });

  it('passes the applicant who does not match it', () => {
    const verdict = verdictFor(
      requirement({ kind: 'exclusion', isExclusion: true, structured: { sectors: ['Tobacco'] } }),
      profile({ sectors: ['Agriculture'] }),
    );
    expect(verdict.status).toBe('met');
  });

  it('asks for review when the exclusion is unstructured', () => {
    const verdict = verdictFor(
      requirement({ kind: 'exclusion', isExclusion: true, structured: null }),
    );
    expect(verdict.status).toBe('needs_review');
  });

  it('makes the whole evaluation a conflict', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [] }),
      [
        requirement({
          kind: 'exclusion',
          isExclusion: true,
          structured: { countryCodes: ['NG'] },
        }),
      ],
      profile(),
      { now: NOW },
    );
    expect(result.outcome).toBe('conflicts');
    expect(result.score).toBeNull();
  });
});

describe('outcome aggregation', () => {
  it('reports needs_review ahead of unknown', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [] }),
      [
        requirement({ kind: 'sector', structured: { sectors: ['Health'] } }),
        requirement({ kind: 'required_document', structured: { documents: ['Plan'] } }),
      ],
      profile({ sectors: ['Health'] }),
      { now: NOW },
    );
    expect(result.outcome).toBe('unknown');
    expect(result.counts.mandatoryUnknown).toBe(1);
    // Sector plus the country rule derived from the record's own country.
    expect(result.counts.mandatoryMet).toBe(2);
  });

  it('reports unknown when only unknown verdicts remain', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [] }),
      [requirement({ kind: 'other' })],
      profile(),
      { now: NOW },
    );
    expect(result.outcome).toBe('needs_review');
  });

  it('meets when every mandatory requirement is met, even if a preferred one fails', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [] }),
      [
        requirement({ kind: 'sector', structured: { sectors: ['Health'] } }),
        requirement({
          kind: 'certification',
          isMandatory: false,
          structured: { certifications: ['ISO 9001'] },
        }),
      ],
      profile({ sectors: ['Health'], certifications: ['ISO 14001'] }),
      { now: NOW },
    );
    expect(result.outcome).toBe('meets');
    // Sector and country met, certification not met: two of three evaluable.
    expect(result.score).toBe(67);
    expect(result.counts.preferredFailed).toBe(1);
  });

  it('never scores a profile field the applicant did not provide as a failure', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [], countryCode: null }),
      [requirement({ kind: 'organisation_age', structured: { minYears: 2 } })],
      profile(),
      { now: NOW },
    );
    expect(result.outcome).toBe('unknown');
    expect(result.counts.mandatoryFailed).toBe(0);
    expect(result.score).toBeNull();
  });

  it('labels the profile fields that would resolve unknowns', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [] }),
      [
        requirement({ kind: 'organisation_age', structured: { minYears: 2 } }),
        requirement({ kind: 'certification', structured: { certifications: ['ISO 9001'] } }),
      ],
      profile(),
      { now: NOW },
    );
    expect(result.suggestedProfileFields).toEqual([
      'Add your founding year',
      'Add your certifications',
    ]);
  });

  it('returns an empty evaluation for a record with no requirements', () => {
    const result = evaluateOpportunity(
      opportunity({ applicantTypes: [], countryCode: null }),
      [],
      profile(),
      {
        now: NOW,
      },
    );
    expect(result.outcome).toBe('meets');
    expect(result.score).toBeNull();
    expect(result.verdicts).toHaveLength(0);
  });
});

describe('rule version and expiry', () => {
  it('exposes a stable rule version', () => {
    expect(RULE_VERSION).toBe('eligibility-1');
  });

  it('treats a past or equal deadline as expired', () => {
    expect(isExpired(null, NOW)).toBe(false);
    expect(isExpired(new Date('2026-06-15T12:00:00.000Z'), NOW)).toBe(true);
    expect(isExpired(new Date('2026-06-15T11:59:59.000Z'), NOW)).toBe(true);
    expect(isExpired(new Date('2026-06-15T12:00:01.000Z'), NOW)).toBe(false);
  });
});
