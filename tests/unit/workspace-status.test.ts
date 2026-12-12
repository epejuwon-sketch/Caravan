import { describe, expect, it } from 'vitest';
import {
  allowedNextStatuses,
  planStatusChange,
  statusGroup,
  APPLICATION_STATUS_LABELS,
} from '@/modules/workspace/status';

const NOW = new Date('2026-04-01T09:00:00.000Z');

function plan(
  from: Parameters<typeof planStatusChange>[0]['from'],
  to: Parameters<typeof planStatusChange>[0]['to'],
  overrides: Partial<Parameters<typeof planStatusChange>[0]> = {},
) {
  return planStatusChange({
    from,
    to,
    hasSubmissionEvidence: false,
    submittedAt: null,
    archivedAt: null,
    now: NOW,
    ...overrides,
  });
}

describe('application status rules', () => {
  it('groups internal preparation, recorded outcomes and inactive states', () => {
    expect(statusGroup('draft')).toBe('internal');
    expect(statusGroup('ready_for_review')).toBe('internal');
    expect(statusGroup('submitted')).toBe('recorded');
    expect(statusGroup('awarded')).toBe('recorded');
    expect(statusGroup('archived')).toBe('inactive');
    expect(statusGroup('withdrawn')).toBe('inactive');
  });

  it('moves freely between internal preparation states', () => {
    const result = plan('draft', 'preparing');
    expect(result).toMatchObject({ ok: true, status: 'preparing', changed: true });
  });

  it('refuses to record a submission without the applicant’s evidence', () => {
    const result = plan('ready_for_review', 'submitted');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('evidence_required');
      expect(result.message).toContain('CARAVAN does not submit');
    }
  });

  it('records the submission date the applicant supplied, never "now"', () => {
    const submittedAt = new Date('2026-03-20T00:00:00.000Z');
    const result = plan('preparing', 'submitted', { hasSubmissionEvidence: true, submittedAt });
    expect(result).toMatchObject({ ok: true, status: 'submitted', submittedAt });
  });

  it('allows a provider outcome after a recorded submission', () => {
    const result = plan('submitted', 'shortlisted', {
      hasSubmissionEvidence: true,
      submittedAt: new Date('2026-03-20T00:00:00.000Z'),
    });
    expect(result).toMatchObject({ ok: true, status: 'shortlisted' });
  });

  it('does not skip from preparation straight to an award', () => {
    const result = plan('preparing', 'awarded', { hasSubmissionEvidence: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('invalid_transition');
  });

  it('stamps archivedAt when archiving and clears it when leaving the archive', () => {
    const archived = plan('draft', 'archived');
    expect(archived).toMatchObject({ ok: true, status: 'archived', archivedAt: NOW });

    const reopened = plan('archived', 'draft');
    expect(reopened.ok).toBe(false);
    if (!reopened.ok) expect(reopened.message).toContain('archived application cannot change');
  });

  it('treats a no-op change as valid but unchanged', () => {
    const result = plan('preparing', 'preparing');
    expect(result).toMatchObject({ ok: true, changed: false });
  });

  it('offers every reachable transition, including the one that needs evidence', () => {
    // The form must offer `submitted`; otherwise an applicant could never supply
    // the evidence that planStatusChange requires.
    expect(allowedNextStatuses('draft')).toEqual([
      'preparing',
      'ready_for_review',
      'submitted',
      'withdrawn',
      'archived',
    ]);
    expect(allowedNextStatuses('submitted')).toEqual([
      'under_review',
      'shortlisted',
      'awarded',
      'rejected',
      'withdrawn',
      'archived',
    ]);
    expect(allowedNextStatuses('archived')).toEqual([]);
  });

  it('labels recorded statuses so the interface never implies CARAVAN submitted', () => {
    expect(APPLICATION_STATUS_LABELS.submitted).toBe('Submitted by you');
    expect(APPLICATION_STATUS_LABELS.awarded).toBe('Successful');
  });
});
