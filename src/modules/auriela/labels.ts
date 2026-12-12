import type { AnswerMode, RecommendationStatus } from './contract';

/**
 * The only three things a recommendation may claim, in the words a person
 * reads. They are the eligibility engine's outcomes, not a model's opinion and
 * never a funding decision.
 */
export const RECOMMENDATION_STATUS_LABELS: Record<RecommendationStatus, string> = {
  appears_eligible: 'Appears eligible',
  appears_ineligible: 'Appears ineligible',
  insufficient_information: 'Insufficient information',
};

export const RECOMMENDATION_STATUS_DETAIL: Record<RecommendationStatus, string> = {
  appears_eligible:
    'The information in your profile meets every requirement CARAVAN could check. This is not a funding decision.',
  appears_ineligible:
    'At least one stated mandatory requirement does not appear to be met by your profile.',
  insufficient_information:
    'Some requirements could not be checked, because the record or your profile is missing a detail. Missing information is not a refusal.',
};

export const RECOMMENDATION_STATUS_VARIANTS: Record<
  RecommendationStatus,
  'positive' | 'warning' | 'danger'
> = {
  appears_eligible: 'positive',
  appears_ineligible: 'danger',
  insufficient_information: 'warning',
};

export const ANSWER_MODE_LABELS: Record<AnswerMode, { title: string; description: string }> = {
  ai: {
    title: 'AURIELA explanation',
    description: 'Generated text. Read it together with the verified facts below.',
  },
  catalogue: {
    title: 'Catalogue search',
    description:
      'CARAVAN ran this search itself. No AI provider is configured, so nothing here is generated text.',
  },
};
