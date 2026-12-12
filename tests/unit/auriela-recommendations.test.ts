import { describe, expect, it } from 'vitest';
import { buildCatalogueAnswer } from '@/modules/auriela/catalogue-answer';
import { EMPTY_SEARCH_INTENT, type SearchIntent } from '@/modules/auriela/search-intent';
import {
  rankRecommendations,
  toRecommendationEligibility,
  type RankCandidate,
  type RecommendationOutcome,
} from '@/modules/auriela/recommendations';
import type { AnswerRecommendation, RetrievedRecord } from '@/modules/auriela/contract';

function candidate(overrides: Partial<RankCandidate> = {}): RankCandidate {
  return {
    opportunityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    title: 'Solar SME Grant',
    countryCode: 'NG',
    countryName: 'Nigeria',
    fundingType: 'grant',
    categorySlug: 'climate-environment',
    categoryName: 'Climate and environment',
    closesAt: new Date('2026-07-01T00:00:00Z'),
    amountLabel: '₦5,000,000',
    hasProvider: true,
    hasSummary: true,
    eligibilityOutcome: 'meets',
    eligibilityScore: 100,
    ...overrides,
  };
}

function intent(overrides: Partial<SearchIntent> = {}): SearchIntent {
  return { ...EMPTY_SEARCH_INTENT, ...overrides };
}

describe('AURIELA ranking', () => {
  it('puts an eligible record above an ineligible one', () => {
    const ranked = rankRecommendations(intent(), [
      candidate({ opportunityId: 'b', eligibilityOutcome: 'conflicts', eligibilityScore: null }),
      candidate({ opportunityId: 'a', eligibilityOutcome: 'meets', eligibilityScore: 100 }),
    ]);

    expect(ranked.map((entry) => entry.opportunityId)).toEqual(['a', 'b']);
  });

  it('never ranks a record with no eligibility assessment as eligible', () => {
    const ranked = rankRecommendations(intent(), [
      candidate({ opportunityId: 'unassessed', eligibilityOutcome: null, eligibilityScore: null }),
      candidate({ opportunityId: 'eligible', eligibilityOutcome: 'meets', eligibilityScore: 50 }),
    ]);

    expect(ranked[0]?.opportunityId).toBe('eligible');
  });

  it('prefers a stated sector over a larger award', () => {
    const ranked = rankRecommendations(intent({ sectorSlugs: ['health'] }), [
      candidate({
        opportunityId: 'rich',
        categorySlug: 'technology-innovation',
        categoryName: 'Technology and innovation',
        amountLabel: '₦500,000,000',
      }),
      candidate({
        opportunityId: 'sector',
        categorySlug: 'health',
        categoryName: 'Health',
        amountLabel: '₦1,000,000',
      }),
    ]);

    expect(ranked[0]?.opportunityId).toBe('sector');
  });

  it('is deterministic when two records are otherwise identical', () => {
    const first = candidate({ opportunityId: 'aaa', title: 'Same Title' });
    const second = candidate({ opportunityId: 'bbb', title: 'Same Title' });

    expect(rankRecommendations(intent(), [second, first]).map((r) => r.opportunityId)).toEqual([
      'aaa',
      'bbb',
    ]);
    expect(rankRecommendations(intent(), [first, second]).map((r) => r.opportunityId)).toEqual([
      'aaa',
      'bbb',
    ]);
  });

  it('explains the position from the record and the verdict, not from a model', () => {
    const [ranked] = rankRecommendations(
      intent({ sectorSlugs: ['climate-environment'], countryCodes: ['NG'] }),
      [candidate()],
    );

    expect(ranked?.reasons[0]).toBe('Appears eligible on the requirements CARAVAN could check.');
    expect(ranked?.reasons).toContain('In Climate and environment.');
    expect(ranked?.reasons).toContain('Open in Nigeria.');
    expect(ranked?.reasons.length).toBeLessThanOrEqual(4);
  });

  it('says a record with no closing date states none', () => {
    const [ranked] = rankRecommendations(intent(), [
      candidate({ closesAt: null, amountLabel: null }),
    ]);

    expect(ranked?.reasons).toContain('The record states no closing date.');
  });
});

describe('AURIELA eligibility mapping', () => {
  const verdicts = [
    { status: 'met' as const, label: 'Registered in Nigeria' },
    { status: 'not_met' as const, label: 'Minimum two years trading' },
    { status: 'unknown' as const, label: 'Annual revenue below ₦50m' },
    { status: 'needs_review' as const, label: 'Independent audit' },
  ];

  it('maps a pass to "appears eligible", never to approval', () => {
    const mapped = toRecommendationEligibility({
      outcome: 'meets',
      score: 100,
      verdicts: [verdicts[0]!],
      suggestedProfileFields: [],
      evaluatedAt: new Date('2026-06-01T00:00:00Z'),
    });

    expect(mapped.status).toBe('appears_eligible');
    expect(mapped.satisfied).toEqual(['Registered in Nigeria']);
    expect(mapped.unmet).toEqual([]);
  });

  it('maps a failed mandatory requirement to "appears ineligible" and drops the score', () => {
    const mapped = toRecommendationEligibility({
      outcome: 'conflicts',
      score: null,
      verdicts,
      suggestedProfileFields: ['annualRevenueAmount'],
      evaluatedAt: new Date('2026-06-01T00:00:00Z'),
    });

    expect(mapped.status).toBe('appears_ineligible');
    expect(mapped.score).toBeNull();
    expect(mapped.unmet).toEqual(['Minimum two years trading']);
  });

  it('maps a missing fact to insufficient information, not to a refusal', () => {
    const mapped = toRecommendationEligibility({
      outcome: 'unknown',
      score: 50,
      verdicts,
      suggestedProfileFields: ['annualRevenueAmount'],
      evaluatedAt: new Date('2026-06-01T00:00:00Z'),
    });

    expect(mapped.status).toBe('insufficient_information');
    expect(mapped.unknown).toEqual(['Annual revenue below ₦50m']);
    expect(mapped.missingProfileFields).toEqual(['annualRevenueAmount']);
  });
});

function record(overrides: Partial<RetrievedRecord> = {}): RetrievedRecord {
  return {
    opportunityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'solar-sme-grant',
    title: 'Solar SME Grant',
    summary: 'A grant.',
    fundingType: 'grant',
    providerName: 'Sunlight Foundation',
    countryName: 'Nigeria',
    countryCode: 'NG',
    currencyCode: 'NGN',
    amountLabel: '₦5,000,000',
    closesAt: '2026-07-01T00:00:00.000Z',
    deadlineTimezone: 'Africa/Lagos',
    applicantTypes: ['sme'],
    categorySlug: 'climate-environment',
    categoryName: 'Climate and environment',
    eligibilitySummary: null,
    eligibilityRequirements: [],
    description: 'Covers hardware.',
    officialUrl: 'https://example.org/apply',
    sourceName: 'Sunlight Foundation source',
    sourceUrl: 'https://example.org/funding',
    lastVerifiedAt: '2026-05-01T00:00:00.000Z',
    verificationStatus: 'verified',
    ...overrides,
  };
}

function recommendation(overrides: Partial<AnswerRecommendation> = {}): AnswerRecommendation {
  return {
    opportunityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'solar-sme-grant',
    title: 'Solar SME Grant',
    providerName: 'Sunlight Foundation',
    countryName: 'Nigeria',
    fundingType: 'grant',
    amountLabel: '₦5,000,000',
    closesAt: '2026-07-01T00:00:00.000Z',
    deadlineTimezone: 'Africa/Lagos',
    officialUrl: 'https://example.org/apply',
    sourceName: 'Sunlight Foundation source',
    sourceUrl: 'https://example.org/funding',
    lastVerifiedAt: '2026-05-01T00:00:00.000Z',
    verificationStatus: 'verified',
    eligibility: null,
    reasons: ['Appears eligible on the requirements CARAVAN could check.'],
    ...overrides,
  };
}

function outcome(overrides: Partial<RecommendationOutcome> = {}): RecommendationOutcome {
  return {
    intent: EMPTY_SEARCH_INTENT,
    profileState: 'no_profile',
    basis: 'catalogue',
    strategy: 'catalogue',
    clarification: null,
    appliedFilters: ['Country: Nigeria'],
    recommendations: [recommendation()],
    records: [record()],
    matched: true,
    ...overrides,
  };
}

describe('AURIELA catalogue answer', () => {
  it('states that no AI provider is configured instead of pretending to explain', () => {
    const answer = buildCatalogueAnswer(outcome());

    expect(answer.mode).toBe('catalogue');
    expect(answer.answer).toContain('no AI provider is configured');
    expect(answer.answer).toContain('Country: Nigeria');
  });

  it('builds facts only from fields the record publishes', () => {
    const answer = buildCatalogueAnswer(outcome());

    expect(answer.facts).toHaveLength(1);
    expect(answer.facts[0]?.statement).toBe(
      '"Solar SME Grant" is published on CARAVAN with a verified record, closes on 1 Jul 2026, and states an award of ₦5,000,000.',
    );
  });

  it('records a missing award or deadline as unknown rather than guessing', () => {
    const answer = buildCatalogueAnswer(
      outcome({
        records: [record({ amountLabel: null, closesAt: null })],
        recommendations: [recommendation({ amountLabel: null, closesAt: null })],
      }),
    );

    expect(answer.unknowns).toContain('"Solar SME Grant" does not state an award amount.');
    expect(answer.unknowns).toContain('"Solar SME Grant" states no closing date.');
  });

  it('tells a user with no profile that eligibility was not assessed', () => {
    const answer = buildCatalogueAnswer(outcome({ profileState: 'no_profile' }));

    expect(answer.unknowns.join(' ')).toContain('Eligibility was not assessed');
    expect(answer.suggestions.join(' ')).toContain('Add an applicant profile');
  });

  it('asks for the missing detail instead of searching on nothing', () => {
    const answer = buildCatalogueAnswer(
      outcome({
        strategy: 'clarification',
        clarification: 'Which country should I search?',
        recommendations: [],
        records: [],
        matched: false,
      }),
    );

    expect(answer.clarification).toBe('Which country should I search?');
    expect(answer.recommendations).toEqual([]);
    expect(answer.citations).toEqual([]);
  });

  it('says plainly that nothing matched, and suggests a broader search', () => {
    const answer = buildCatalogueAnswer(
      outcome({ strategy: 'no_match', recommendations: [], records: [], matched: false }),
    );

    expect(answer.answer).toContain('No published, verified, open record matched');
    expect(answer.facts).toEqual([]);
    expect(answer.suggestions.join(' ')).toContain('Broaden the search');
  });
});
