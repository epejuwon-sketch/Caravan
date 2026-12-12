import { describe, expect, it } from 'vitest';
import { assembleAnswer, modelAnswerSchema, renderAnswerText } from '@/modules/auriela/answer';
import type { RetrievedRecord } from '@/modules/auriela/contract';

function record(overrides: Partial<RetrievedRecord> = {}): RetrievedRecord {
  return {
    opportunityId: '11111111-1111-4111-8111-111111111111',
    slug: 'solar-grant',
    title: 'Solar Grant',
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

const payload = (overrides: Record<string, unknown> = {}) => ({
  answer: 'One grant matches your question.',
  facts: [{ opportunityId: '11111111-1111-4111-8111-111111111111', statement: 'Award is ₦5m.' }],
  sourceNotes: [],
  suggestions: ['Prepare a budget.'],
  unknowns: ['Number of awards is not stated.'],
  clarification: null,
  ...overrides,
});

describe('assembleAnswer', () => {
  it('keeps facts that cite a retrieved record and links the citation', () => {
    const answer = assembleAnswer(modelAnswerSchema.parse(payload()), [record()]);

    expect(answer.facts).toHaveLength(1);
    expect(answer.citations).toHaveLength(1);
    expect(answer.citations[0]).toMatchObject({
      slug: 'solar-grant',
      officialUrl: 'https://example.org/apply',
      verificationStatus: 'verified',
    });
    expect(answer.droppedCitations).toBe(0);
  });

  it('drops a fact that cites a record the model was never given', () => {
    const answer = assembleAnswer(
      modelAnswerSchema.parse(
        payload({
          facts: [
            { opportunityId: 'ghost-record', statement: 'Awards are guaranteed.' },
            { opportunityId: '11111111-1111-4111-8111-111111111111', statement: 'Award is ₦5m.' },
          ],
        }),
      ),
      [record()],
    );

    expect(answer.facts).toHaveLength(1);
    expect(answer.facts[0]?.statement).toBe('Award is ₦5m.');
    expect(answer.droppedCitations).toBe(1);
    expect(answer.citations.map((citation) => citation.opportunityId)).toEqual([
      '11111111-1111-4111-8111-111111111111',
    ]);
  });

  it('does not cite a record that no statement referenced', () => {
    const answer = assembleAnswer(
      modelAnswerSchema.parse(payload({ facts: [], sourceNotes: [] })),
      [record()],
    );

    expect(answer.citations).toEqual([]);
  });

  it('normalises a blank clarification to null', () => {
    const answer = assembleAnswer(modelAnswerSchema.parse(payload({ clarification: '   ' })), [
      record(),
    ]);
    expect(answer.clarification).toBeNull();
  });
});

describe('modelAnswerSchema', () => {
  it('rejects an empty answer', () => {
    expect(modelAnswerSchema.safeParse(payload({ answer: '   ' })).success).toBe(false);
  });

  it('rejects more suggestions than the interface can show', () => {
    const many = Array.from({ length: 9 }, (_, index) => `Suggestion ${index}`);
    expect(modelAnswerSchema.safeParse(payload({ suggestions: many })).success).toBe(false);
  });

  it('accepts a payload without optional arrays', () => {
    const parsed = modelAnswerSchema.safeParse({ answer: 'Nothing matched.' });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.facts).toEqual([]);
      expect(parsed.data.suggestions).toEqual([]);
    }
  });
});

describe('renderAnswerText', () => {
  it('includes the answer, suggestions and unknowns without inventing sections', () => {
    const answer = assembleAnswer(modelAnswerSchema.parse(payload()), [record()]);
    const text = renderAnswerText(answer);

    expect(text).toContain('One grant matches your question.');
    expect(text).toContain('Suggestions:');
    expect(text).toContain('Not stated in the verified record:');
    expect(text).not.toContain('Verified on CARAVAN');
  });
});
