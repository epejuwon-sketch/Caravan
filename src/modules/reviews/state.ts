/**
 * Internal review rules.
 *
 * An organisation reviews its own application before it sends it anywhere. This
 * state machine is deliberately separate from `application_status`: completing a
 * review never marks an application submitted, successful or rejected, and an
 * internal recommendation is never presented as a funding provider's decision.
 */
import type {
  ReviewCommentKind,
  ReviewCommentVisibility,
  ReviewRecommendation,
  ReviewState,
} from '@/server/db/schema/enums';

export const REVIEW_STATES = [
  'assigned',
  'in_review',
  'info_requested',
  'completed',
] as const satisfies readonly ReviewState[];

export const REVIEW_STATE_LABELS: Record<ReviewState, string> = {
  assigned: 'Assigned',
  in_review: 'In review',
  info_requested: 'Additional information requested',
  completed: 'Review completed',
};

export const REVIEW_STATE_DESCRIPTIONS: Record<ReviewState, string> = {
  assigned: 'A reviewer is assigned. No assessment has been recorded yet.',
  in_review: 'A reviewer has started recording assessments.',
  info_requested:
    'The organisation asked the applicant for information and is waiting for a reply.',
  completed:
    'The organisation recorded an internal recommendation. Nothing was sent to the provider.',
};

export const REVIEW_RECOMMENDATIONS = [
  'proceed',
  'further_preparation',
  'do_not_proceed',
  'unable_to_assess',
] as const satisfies readonly ReviewRecommendation[];

export const REVIEW_RECOMMENDATION_LABELS: Record<ReviewRecommendation, string> = {
  proceed: 'Recommend proceeding',
  further_preparation: 'Recommend further preparation',
  do_not_proceed: 'Recommend not proceeding',
  unable_to_assess: 'Unable to assess',
};

export const REVIEW_RECOMMENDATION_DESCRIPTIONS: Record<ReviewRecommendation, string> = {
  proceed: 'The organisation considers the application ready to send. This is an internal view.',
  further_preparation: 'The application needs more work before it is sent.',
  do_not_proceed: 'The organisation decided not to pursue this opportunity.',
  unable_to_assess: 'The organisation could not reach a view from the information available.',
};

const ALLOWED_TRANSITIONS: Record<ReviewState, readonly ReviewState[]> = {
  assigned: ['assigned', 'in_review', 'info_requested', 'completed'],
  in_review: ['in_review', 'info_requested', 'completed'],
  info_requested: ['in_review', 'info_requested', 'completed'],
  // Reopening is allowed so a completed review can be corrected; it is audited.
  completed: ['in_review'],
};

export type ReviewTransitionPlan =
  | {
      ok: true;
      state: ReviewState;
      startedAt: Date | null;
      completedAt: Date | null;
      recommendation: ReviewRecommendation | null;
    }
  | { ok: false; code: string; message: string };

/**
 * Decides whether a review may move to `to`, and which columns that implies.
 * Pure: the service applies the plan.
 */
export function planReviewTransition(input: {
  from: ReviewState;
  to: ReviewState;
  hasActiveReviewer: boolean;
  assessmentCount: number;
  recommendation: ReviewRecommendation | null;
  startedAt: Date | null;
  completedAt: Date | null;
  now: Date;
}): ReviewTransitionPlan {
  const { from, to, now } = input;

  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    return {
      ok: false,
      code: 'invalid_transition',
      message: `A review cannot move from ${REVIEW_STATE_LABELS[from].toLowerCase()} to ${REVIEW_STATE_LABELS[to].toLowerCase()}.`,
    };
  }

  if (from === to) {
    return {
      ok: true,
      state: to,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      recommendation: input.recommendation,
    };
  }

  if (to !== 'completed' && !input.hasActiveReviewer) {
    return {
      ok: false,
      code: 'no_reviewer',
      message: 'Assign at least one reviewer before moving this review forward.',
    };
  }

  if (to === 'completed') {
    if (!input.hasActiveReviewer) {
      return {
        ok: false,
        code: 'no_reviewer',
        message: 'Assign at least one reviewer before completing this review.',
      };
    }
    if (input.assessmentCount === 0) {
      return {
        ok: false,
        code: 'no_assessments',
        message:
          'Record at least one criterion assessment before completing the review. A review without an assessment is not a review.',
      };
    }
    if (!input.recommendation) {
      return {
        ok: false,
        code: 'recommendation_required',
        message: 'Choose an internal recommendation before completing the review.',
      };
    }
    return {
      ok: true,
      state: 'completed',
      startedAt: input.startedAt ?? now,
      completedAt: now,
      recommendation: input.recommendation,
    };
  }

  return {
    ok: true,
    state: to,
    startedAt: input.startedAt ?? now,
    completedAt: null,
    recommendation: null,
  };
}

/** The states a review may move to next, for the status form. */
export function allowedReviewStates(from: ReviewState): ReviewState[] {
  return ALLOWED_TRANSITIONS[from].filter((to) => to !== from);
}

export type ReviewCommentLike = {
  kind: ReviewCommentKind;
  visibility: ReviewCommentVisibility;
};

/**
 * The single visibility rule. `internal` is for organisation reviewers and
 * managers only; an applicant may only ever see `shared` rows. Rendering code
 * calls this rather than re-implementing the check.
 */
export function canViewComment(
  viewer: 'applicant' | 'internal',
  comment: ReviewCommentLike,
): boolean {
  if (viewer === 'internal') return true;
  return comment.visibility === 'shared';
}

/** An applicant may answer an information request, and nothing else. */
export function applicantMayReplyTo(comment: ReviewCommentLike): boolean {
  return comment.kind === 'info_request' && comment.visibility === 'shared';
}
