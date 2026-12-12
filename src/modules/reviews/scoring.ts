/**
 * Internal review scoring.
 *
 * The score answers one narrow question: how much of the organisation's own
 * review criteria has this reviewer assessed, and how did they assess it. It is
 * not a probability of funding and is never labelled as one.
 *
 * Formula (per reviewer):
 *   value  = meets 1.0, partially_meets 0.5, does_not_meet 0.0
 *   percent = 100 × Σ(weight × value) / Σ(weight)   over the criteria that reviewer assessed
 *
 * `unable_to_assess` and a missing assessment are excluded from both the numerator
 * and the denominator, so an unassessed criterion can never be silently counted as
 * a zero. Coverage reports how much of the criteria set was actually assessed.
 */
import type { ReviewAssessmentVerdict } from '@/server/db/schema/enums';

const VERDICT_VALUE: Record<Exclude<ReviewAssessmentVerdict, 'unable_to_assess'>, number> = {
  meets: 1,
  partially_meets: 0.5,
  does_not_meet: 0,
};

export type ScoringCriterion = {
  id: string;
  title: string;
  weight: number;
  isRequired: boolean;
};

export type ScoringAssessment = {
  criterionId: string;
  reviewerUserId: string;
  verdict: ReviewAssessmentVerdict;
};

export type ReviewerScore = {
  reviewerUserId: string;
  assessedCount: number;
  /** Weighted percent over the criteria this reviewer assessed; null when none counted. */
  weightedPercent: number | null;
  /** True when every required criterion has an assessment from this reviewer. */
  complete: boolean;
  missingRequired: string[];
  unableCount: number;
};

export type ReviewScores = {
  criteriaCount: number;
  reviewers: ReviewerScore[];
  /** Mean of the reviewers whose own assessment is complete; null when there are none. */
  averageCompletePercent: number | null;
  coverage: {
    assessedWeight: number;
    totalWeight: number;
    percent: number;
    unassessedRequired: string[];
  };
  /** True when at least one reviewer assessed every required criterion. */
  complete: boolean;
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computeReviewScores(input: {
  criteria: readonly ScoringCriterion[];
  assessments: readonly ScoringAssessment[];
}): ReviewScores {
  const criteria = input.criteria;
  const byId = new Map(criteria.map((criterion) => [criterion.id, criterion]));

  const totalWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  const requiredCriteria = criteria.filter((criterion) => criterion.isRequired);

  // Coverage counts a criterion as covered when any reviewer produced a countable
  // verdict for it.
  const coveredCriteria = new Set(
    input.assessments
      .filter((assessment) => assessment.verdict !== 'unable_to_assess')
      .filter((assessment) => byId.has(assessment.criterionId))
      .map((assessment) => assessment.criterionId),
  );
  const assessedWeight = criteria
    .filter((criterion) => coveredCriteria.has(criterion.id))
    .reduce((sum, criterion) => sum + criterion.weight, 0);

  const reviewerIds = [...new Set(input.assessments.map((a) => a.reviewerUserId))].sort();

  const reviewers: ReviewerScore[] = reviewerIds.map((reviewerUserId) => {
    const own = input.assessments.filter(
      (assessment) => assessment.reviewerUserId === reviewerUserId,
    );
    const ownByCriterion = new Map(own.map((assessment) => [assessment.criterionId, assessment]));

    let weightSum = 0;
    let valueSum = 0;
    let unableCount = 0;

    for (const assessment of own) {
      const criterion = byId.get(assessment.criterionId);
      if (!criterion) continue;
      if (assessment.verdict === 'unable_to_assess') {
        unableCount += 1;
        continue;
      }
      weightSum += criterion.weight;
      valueSum += criterion.weight * VERDICT_VALUE[assessment.verdict];
    }

    const missingRequired = requiredCriteria
      .filter((criterion) => {
        const assessment = ownByCriterion.get(criterion.id);
        return !assessment || assessment.verdict === 'unable_to_assess';
      })
      .map((criterion) => criterion.title);

    return {
      reviewerUserId,
      assessedCount: own.length,
      weightedPercent: weightSum > 0 ? round1((valueSum / weightSum) * 100) : null,
      complete: missingRequired.length === 0,
      missingRequired,
      unableCount,
    };
  });

  const completeScores = reviewers
    .filter((reviewer) => reviewer.complete)
    .map((reviewer) => reviewer.weightedPercent)
    .filter((value): value is number => value !== null);

  return {
    criteriaCount: criteria.length,
    reviewers,
    averageCompletePercent:
      completeScores.length > 0
        ? round1(completeScores.reduce((sum, value) => sum + value, 0) / completeScores.length)
        : null,
    coverage: {
      assessedWeight,
      totalWeight,
      percent: totalWeight > 0 ? round1((assessedWeight / totalWeight) * 100) : 0,
      unassessedRequired: requiredCriteria
        .filter((criterion) => !coveredCriteria.has(criterion.id))
        .map((criterion) => criterion.title),
    },
    complete:
      requiredCriteria.length > 0 &&
      requiredCriteria.every((criterion) => coveredCriteria.has(criterion.id)),
  };
}
