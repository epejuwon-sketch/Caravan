import { describe, expect, it } from 'vitest';
import {
  computeReviewScores,
  type ScoringAssessment,
  type ScoringCriterion,
} from '@/modules/reviews/scoring';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const REVIEWER_ONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REVIEWER_TWO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const criteria: ScoringCriterion[] = [
  { id: A, title: 'Project plan', weight: 2, isRequired: true },
  { id: B, title: 'Budget', weight: 1, isRequired: true },
  { id: C, title: 'Letters of support', weight: 1, isRequired: false },
];

function assess(
  criterionId: string,
  verdict: ScoringAssessment['verdict'],
  reviewerUserId = REVIEWER_ONE,
): ScoringAssessment {
  return { criterionId, reviewerUserId, verdict };
}

describe('internal review scoring', () => {
  it('weights the verdicts and reports the exact percent', () => {
    const scores = computeReviewScores({
      criteria,
      assessments: [assess(A, 'meets'), assess(B, 'does_not_meet')],
    });

    expect(scores.reviewers).toHaveLength(1);
    expect(scores.reviewers[0]!.weightedPercent).toBe(66.7);
    expect(scores.reviewers[0]!.complete).toBe(true);
    expect(scores.averageCompletePercent).toBe(66.7);
  });

  it('excludes a missing assessment instead of counting it as a zero', () => {
    const scores = computeReviewScores({
      criteria,
      assessments: [assess(A, 'meets')],
    });

    const reviewer = scores.reviewers[0]!;
    expect(reviewer.weightedPercent).toBe(100);
    expect(reviewer.complete).toBe(false);
    expect(reviewer.missingRequired).toEqual(['Budget']);
    // The required budget criterion is still unassessed across the review.
    expect(scores.coverage.unassessedRequired).toEqual(['Budget']);
    expect(scores.complete).toBe(false);
  });

  it('counts unable_to_assess as coverage but not as a score', () => {
    const scores = computeReviewScores({
      criteria,
      assessments: [assess(A, 'unable_to_assess'), assess(B, 'meets')],
    });

    const reviewer = scores.reviewers[0]!;
    expect(reviewer.unableCount).toBe(1);
    expect(reviewer.weightedPercent).toBe(100);
    expect(reviewer.complete).toBe(false);
    expect(reviewer.missingRequired).toEqual(['Project plan']);
  });

  it('keeps each reviewer’s score separate and averages only complete ones', () => {
    const scores = computeReviewScores({
      criteria,
      assessments: [
        assess(A, 'meets', REVIEWER_ONE),
        assess(B, 'meets', REVIEWER_ONE),
        assess(A, 'partially_meets', REVIEWER_TWO),
      ],
    });

    const one = scores.reviewers.find((row) => row.reviewerUserId === REVIEWER_ONE)!;
    const two = scores.reviewers.find((row) => row.reviewerUserId === REVIEWER_TWO)!;

    expect(one.weightedPercent).toBe(100);
    expect(two.weightedPercent).toBe(50);
    expect(two.complete).toBe(false);
    expect(scores.averageCompletePercent).toBe(100);
  });

  it('reports no score when nothing was assessed', () => {
    const scores = computeReviewScores({ criteria, assessments: [] });
    expect(scores.reviewers).toHaveLength(0);
    expect(scores.averageCompletePercent).toBeNull();
    expect(scores.coverage.percent).toBe(0);
    expect(scores.complete).toBe(false);
  });

  it('reports zero coverage and no score when no criteria exist', () => {
    const scores = computeReviewScores({ criteria: [], assessments: [] });
    expect(scores.criteriaCount).toBe(0);
    expect(scores.coverage.percent).toBe(0);
    expect(scores.complete).toBe(false);
  });
});
