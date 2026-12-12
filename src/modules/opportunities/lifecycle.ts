import type { PublicationStatus } from '@/server/db/schema/enums';

/**
 * Opportunity lifecycle rules.
 *
 * DRAFT ─submit→ IN_REVIEW ─approve→ PUBLISHED ─expire→ EXPIRED
 *                        └─reject→ REJECTED ─submit→ IN_REVIEW
 * PUBLISHED / IN_REVIEW ─withdraw→ WITHDRAWN ─submit→ IN_REVIEW
 * Any unpublished state ─archive→ ARCHIVED
 *
 * The rules live here so services, UI and tests share one source of truth. The
 * database still enforces that nothing is published without verification.
 */
export const LIFECYCLE_ACTIONS = [
  'submit',
  'approve',
  'reject',
  'withdraw',
  'expire',
  'archive',
] as const;

export type LifecycleAction = (typeof LIFECYCLE_ACTIONS)[number];

const TRANSITIONS: Record<
  PublicationStatus,
  Partial<Record<LifecycleAction, PublicationStatus>>
> = {
  draft: { submit: 'in_review', archive: 'archived' },
  in_review: { approve: 'published', reject: 'rejected', withdraw: 'withdrawn' },
  published: { withdraw: 'withdrawn', expire: 'expired' },
  rejected: { submit: 'in_review', archive: 'archived' },
  expired: { submit: 'in_review', archive: 'archived' },
  withdrawn: { submit: 'in_review', archive: 'archived' },
  archived: {},
};

export const LIFECYCLE_ACTION_LABELS: Record<LifecycleAction, string> = {
  submit: 'Submit for review',
  approve: 'Approve and publish',
  reject: 'Reject submission',
  withdraw: 'Withdraw',
  expire: 'Mark expired',
  archive: 'Archive',
};

export function canTransition(status: PublicationStatus, action: LifecycleAction): boolean {
  return Boolean(TRANSITIONS[status][action]);
}

export function nextStatus(
  status: PublicationStatus,
  action: LifecycleAction,
): PublicationStatus | null {
  return TRANSITIONS[status][action] ?? null;
}

export function availableActions(status: PublicationStatus): LifecycleAction[] {
  return LIFECYCLE_ACTIONS.filter((action) => canTransition(status, action));
}

/** States where the full record can be edited without re-review. */
export function isFullyEditable(status: PublicationStatus): boolean {
  return status === 'draft' || status === 'rejected';
}

/** States where editing is allowed but the record stays in the review flow. */
export function isEditable(status: PublicationStatus): boolean {
  return isFullyEditable(status) || status === 'in_review' || status === 'published';
}

/**
 * Fields whose change invalidates a verification. Editing any of them on a
 * published record sends it back to review with `stale` verification.
 */
export const CRITICAL_FIELDS = [
  'title',
  'fundingType',
  'fundingModel',
  'categoryId',
  'providerId',
  'sourceId',
  'currencyCode',
  'amountMin',
  'amountMax',
  'amountFixed',
  'equityPercent',
  'loanInterestRatePercent',
  'geographicScope',
  'countryCode',
  'regionCode',
  'opensAt',
  'closesAt',
  'deadlineTimezone',
  'officialUrl',
  'applicantTypes',
] as const;

export type CriticalField = (typeof CRITICAL_FIELDS)[number];

export function touchesCriticalFields(changedFields: readonly string[]): boolean {
  return changedFields.some((field) => (CRITICAL_FIELDS as readonly string[]).includes(field));
}
