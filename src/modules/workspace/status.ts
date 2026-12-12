/**
 * Application status rules.
 *
 * Two kinds of status are deliberately kept apart:
 *
 * - Internal preparation (interested, preparing, ready for review) describes work
 *   the applicant is doing inside CARAVAN.
 * - Recorded outcome (submitted, under review, shortlisted, successful,
 *   unsuccessful) is the applicant's own record of what happened outside CARAVAN.
 *
 * CARAVAN has no submission integration, so no status here may ever be described
 * as confirmed by a funding provider.
 */
import type { ApplicationStatus } from '@/server/db/schema/enums';

export const APPLICATION_STATUSES = [
  'draft',
  'preparing',
  'ready_for_review',
  'submitted',
  'under_review',
  'shortlisted',
  'awarded',
  'rejected',
  'withdrawn',
  'archived',
] as const satisfies readonly ApplicationStatus[];

export type ApplicationStatusValue = (typeof APPLICATION_STATUSES)[number];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatusValue, string> = {
  draft: 'Interested',
  preparing: 'Preparing',
  ready_for_review: 'Ready for review',
  submitted: 'Submitted by you',
  under_review: 'Under review',
  shortlisted: 'Shortlisted',
  awarded: 'Successful',
  rejected: 'Unsuccessful',
  withdrawn: 'Withdrawn',
  archived: 'Archived',
};

export const APPLICATION_STATUS_DESCRIPTIONS: Record<ApplicationStatusValue, string> = {
  draft: 'You are considering this opportunity. Nothing has been prepared yet.',
  preparing: 'You are working through the checklist and gathering documents.',
  ready_for_review: 'Your preparation is complete and you consider the application ready to send.',
  submitted:
    'You recorded that you submitted this application outside CARAVAN. CARAVAN did not submit it.',
  under_review: 'You recorded that the funding provider is reviewing the application.',
  shortlisted: 'You recorded that the provider shortlisted the application.',
  awarded: 'You recorded that the application was successful.',
  rejected: 'You recorded that the application was unsuccessful.',
  withdrawn: 'You withdrew from this application.',
  archived: 'Archived for your records. An archived application is not active.',
};

export const INTERNAL_STATUSES = ['draft', 'preparing', 'ready_for_review'] as const;
export const RECORDED_STATUSES = [
  'submitted',
  'under_review',
  'shortlisted',
  'awarded',
  'rejected',
] as const;

export type StatusGroup = 'internal' | 'recorded' | 'inactive';

export function statusGroup(status: ApplicationStatusValue): StatusGroup {
  if ((INTERNAL_STATUSES as readonly string[]).includes(status)) return 'internal';
  if ((RECORDED_STATUSES as readonly string[]).includes(status)) return 'recorded';
  return 'inactive';
}

const ALLOWED_TRANSITIONS: Record<ApplicationStatusValue, readonly ApplicationStatusValue[]> = {
  draft: ['draft', 'preparing', 'ready_for_review', 'submitted', 'withdrawn', 'archived'],
  preparing: ['draft', 'preparing', 'ready_for_review', 'submitted', 'withdrawn', 'archived'],
  ready_for_review: [
    'draft',
    'preparing',
    'ready_for_review',
    'submitted',
    'withdrawn',
    'archived',
  ],
  submitted: ['under_review', 'shortlisted', 'awarded', 'rejected', 'withdrawn', 'archived'],
  under_review: ['shortlisted', 'awarded', 'rejected', 'withdrawn', 'archived'],
  shortlisted: ['awarded', 'rejected', 'withdrawn', 'archived'],
  awarded: ['archived'],
  rejected: ['archived'],
  withdrawn: ['archived'],
  archived: [],
};

/** Statuses that assert something happened outside CARAVAN, so they need evidence. */
export function requiresSubmissionEvidence(status: ApplicationStatusValue): boolean {
  return (RECORDED_STATUSES as readonly string[]).includes(status);
}

export type TransitionPlan =
  | {
      ok: true;
      status: ApplicationStatusValue;
      submittedAt: Date | null;
      archivedAt: Date | null;
      changed: boolean;
    }
  | { ok: false; code: 'invalid_transition' | 'evidence_required'; message: string };

/**
 * Decides whether a status change is allowed and which columns it must write.
 * Pure: the service applies the plan, the interface renders from the same rules.
 */
export function planStatusChange(input: {
  from: ApplicationStatusValue;
  to: ApplicationStatusValue;
  hasSubmissionEvidence: boolean;
  submittedAt: Date | null;
  archivedAt: Date | null;
  now: Date;
}): TransitionPlan {
  const { from, to, hasSubmissionEvidence, now } = input;

  if (from === to) {
    return {
      ok: true,
      status: to,
      submittedAt: input.submittedAt,
      archivedAt: input.archivedAt,
      changed: false,
    };
  }

  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    return {
      ok: false,
      code: 'invalid_transition',
      message:
        from === 'archived'
          ? 'An archived application cannot change status. Start a new application instead.'
          : `An application cannot move from ${APPLICATION_STATUS_LABELS[from].toLowerCase()} to ${APPLICATION_STATUS_LABELS[to].toLowerCase()}.`,
    };
  }

  if (requiresSubmissionEvidence(to) && !hasSubmissionEvidence && !input.submittedAt) {
    return {
      ok: false,
      code: 'evidence_required',
      message:
        'Record when you submitted and the reference the provider gave you before marking this as submitted. CARAVAN does not submit applications, so it will not claim one was sent without your record.',
    };
  }

  return {
    ok: true,
    status: to,
    submittedAt: input.submittedAt ?? (requiresSubmissionEvidence(to) ? now : null),
    archivedAt: to === 'archived' ? (input.archivedAt ?? now) : null,
    changed: true,
  };
}

/**
 * The statuses an application may move to next, for rendering the status form.
 * `submitted` is always offered while it is reachable: the form is where the
 * applicant supplies the evidence, and `planStatusChange` refuses the change
 * without it. Hiding it here would leave no way to record a real submission.
 */
export function allowedNextStatuses(from: ApplicationStatusValue): ApplicationStatusValue[] {
  return ALLOWED_TRANSITIONS[from].filter((to) => to !== from);
}
