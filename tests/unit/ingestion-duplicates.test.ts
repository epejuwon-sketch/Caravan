import { describe, expect, it } from 'vitest';
import { scoreDuplicates, type ExistingRecord } from '@/modules/ingestion/duplicates';
import { canPlatform, type Actor } from '@/modules/identity/permissions';
import { candidateStage, PIPELINE_STAGE_LABELS } from '@/modules/ingestion/pipeline';

const existing: ExistingRecord[] = [
  {
    id: 'opp-1',
    title: 'SME Growth Grant 2027',
    officialUrl: 'https://grants.gov.ng/funding/sme-growth-2027?utm_source=feed',
    providerName: 'Bank of Industry',
  },
  {
    id: 'opp-2',
    title: 'Agriculture Development Fund',
    officialUrl: 'https://grants.gov.ng/funding/agriculture',
    providerName: 'Federal Ministry of Agriculture',
  },
  {
    id: 'opp-3',
    title: 'Women in Tech Scholarship',
    officialUrl: 'https://scholarships.example.org/women-in-tech',
    providerName: 'Example Foundation',
  },
];

describe('scoreDuplicates', () => {
  it('matches on the canonical official URL regardless of tracking parameters', () => {
    const matches = scoreDuplicates(
      {
        title: 'A different headline',
        sourceUrl: 'https://grants.gov.ng/funding/sme-growth-2027',
        providerName: null,
      },
      existing,
    );

    expect(matches[0]?.opportunityId).toBe('opp-1');
    expect(matches[0]?.strength).toBe('canonical_url');
  });

  it('matches the same provider and title with a different URL', () => {
    const matches = scoreDuplicates(
      {
        title: 'Agriculture Development Fund',
        sourceUrl: 'https://agriculture.gov.ng/new-portal/fund',
        providerName: 'Federal Ministry of Agriculture',
      },
      existing,
    );

    expect(matches[0]?.opportunityId).toBe('opp-2');
    expect(matches[0]?.strength).toBe('provider_and_title');
  });

  it('flags a near-identical title when the provider is not stated', () => {
    const matches = scoreDuplicates(
      {
        title: 'Women in Tech Scholarship 2027',
        sourceUrl: 'https://another.example/women',
        providerName: null,
      },
      existing,
    );

    expect(matches[0]?.opportunityId).toBe('opp-3');
    expect(matches[0]?.strength).toBe('similar_title');
  });

  it('returns nothing for an unrelated record', () => {
    const matches = scoreDuplicates(
      {
        title: 'Blue Economy Research Call',
        sourceUrl: 'https://research.example/blue-economy',
        providerName: 'Marine Institute',
      },
      existing,
    );

    expect(matches).toHaveLength(0);
  });

  it('caps the number of suggestions', () => {
    const many: ExistingRecord[] = Array.from({ length: 12 }, (_, index) => ({
      id: `opp-${index}`,
      title: 'SME Growth Grant 2027',
      officialUrl: `https://grants.gov.ng/funding/${index}`,
      providerName: 'Bank of Industry',
    }));

    const matches = scoreDuplicates(
      {
        title: 'SME Growth Grant 2027',
        sourceUrl: 'https://grants.gov.ng/new',
        providerName: 'Bank of Industry',
      },
      many,
    );

    expect(matches.length).toBeLessThanOrEqual(5);
  });
});

describe('ingestion permissions', () => {
  const allowed: Record<string, Actor['platformRole'][]> = {
    'platform.ingestion.run': ['owner', 'admin', 'reviewer'],
    'platform.ingestion.review': ['owner', 'admin', 'reviewer'],
  };

  it.each(Object.entries(allowed))(
    '%s is limited to the intended staff roles',
    (permission, roles) => {
      const roleSet = new Set<Actor['platformRole']>(['owner', 'admin', 'reviewer', 'member']);
      for (const role of roleSet) {
        expect(canPlatform(role, permission as never)).toBe(roles.includes(role));
      }
    },
  );
});

describe('candidateStage', () => {
  it('maps stored statuses to pipeline stages', () => {
    expect(candidateStage('pending_review')).toBe('discovered');
    expect(candidateStage('promoted')).toBe('imported');
    expect(candidateStage('rejected')).toBe('rejected');
    expect(candidateStage('duplicate')).toBe('duplicate');
  });

  it('has a label for every stage', () => {
    for (const status of ['pending_review', 'promoted', 'rejected', 'duplicate'] as const) {
      expect(PIPELINE_STAGE_LABELS[candidateStage(status)]).toBeTruthy();
    }
  });
});
