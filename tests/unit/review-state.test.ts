import { describe, expect, it } from 'vitest';
import {
  allowedReviewStates,
  applicantMayReplyTo,
  canViewComment,
  planReviewTransition,
} from '@/modules/reviews/state';

const NOW = new Date('2026-05-01T10:00:00.000Z');

function plan(overrides: Partial<Parameters<typeof planReviewTransition>[0]> = {}) {
  return planReviewTransition({
    from: 'assigned',
    to: 'in_review',
    hasActiveReviewer: true,
    assessmentCount: 1,
    recommendation: null,
    startedAt: null,
    completedAt: null,
    now: NOW,
    ...overrides,
  });
}

describe('internal review transitions', () => {
  it('starts a review and stamps the start time', () => {
    const result = plan();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state).toBe('in_review');
    expect(result.startedAt).toEqual(NOW);
    expect(result.completedAt).toBeNull();
  });

  it('refuses to move a review forward without a reviewer', () => {
    const result = plan({ hasActiveReviewer: false });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('no_reviewer');
  });

  it('refuses completion without an assessment, a recommendation or a reviewer', () => {
    const noAssessment = plan({ to: 'completed', assessmentCount: 0, recommendation: 'proceed' });
    expect(noAssessment.ok).toBe(false);
    if (!noAssessment.ok) expect(noAssessment.code).toBe('no_assessments');

    const noRecommendation = plan({ to: 'completed', recommendation: null });
    expect(noRecommendation.ok).toBe(false);
    if (!noRecommendation.ok) expect(noRecommendation.code).toBe('recommendation_required');

    const noReviewer = plan({
      to: 'completed',
      hasActiveReviewer: false,
      recommendation: 'proceed',
    });
    expect(noReviewer.ok).toBe(false);
    if (!noReviewer.ok) expect(noReviewer.code).toBe('no_reviewer');
  });

  it('completes with a recommendation and a completion time', () => {
    const result = plan({ to: 'completed', recommendation: 'further_preparation' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state).toBe('completed');
    expect(result.recommendation).toBe('further_preparation');
    expect(result.completedAt).toEqual(NOW);
  });

  it('never moves a completed review back to assigned and offers only reopen', () => {
    const result = plan({ from: 'completed', to: 'assigned' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('invalid_transition');
    expect(allowedReviewStates('completed')).toEqual(['in_review']);
  });

  it('clears the outcome when reopening a completed review', () => {
    const result = plan({
      from: 'completed',
      to: 'in_review',
      recommendation: null,
      completedAt: NOW,
      startedAt: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.completedAt).toBeNull();
    expect(result.recommendation).toBeNull();
  });

  it('treats a same-state transition as a no-op, not an error', () => {
    const result = plan({ from: 'in_review', to: 'in_review' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state).toBe('in_review');
  });
});

describe('review comment visibility', () => {
  it('never shows an internal note to an applicant', () => {
    expect(canViewComment('applicant', { kind: 'note', visibility: 'internal' })).toBe(false);
    expect(canViewComment('applicant', { kind: 'info_request', visibility: 'shared' })).toBe(true);
    expect(canViewComment('applicant', { kind: 'response', visibility: 'shared' })).toBe(true);
  });

  it('shows everything to an internal reviewer', () => {
    expect(canViewComment('internal', { kind: 'note', visibility: 'internal' })).toBe(true);
    expect(canViewComment('internal', { kind: 'info_request', visibility: 'shared' })).toBe(true);
  });

  it('only lets an applicant reply to a shared information request', () => {
    expect(applicantMayReplyTo({ kind: 'info_request', visibility: 'shared' })).toBe(true);
    expect(applicantMayReplyTo({ kind: 'note', visibility: 'internal' })).toBe(false);
    expect(applicantMayReplyTo({ kind: 'response', visibility: 'shared' })).toBe(false);
  });
});
