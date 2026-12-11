import type {
  RiskLevel,
  RiskReviewOutcome,
  RiskReviewStatus,
  SecurityAlertActivityKind,
  SecurityAlertPriority,
  SecurityAlertState,
  SecurityCaseStatus,
  SecurityEventCategory,
  SecurityEventTrust,
  SecurityProcessingStatus,
} from '@/server/db/schema/enums';

/**
 * Human labels for every OLAJI enum.
 *
 * Nothing in the admin surface prints a raw key. A reviewer should read "Sessions
 * and access control", not `session`; and a regression test asserts that the raw
 * values never reach the page.
 */

export const CATEGORY_LABELS: Record<SecurityEventCategory, string> = {
  identity: 'Identity and authentication',
  session: 'Sessions and access control',
  account: 'Account and organisation changes',
  application: 'Application integrity',
  opportunity: 'Opportunity and provider integrity',
  document: 'Document security',
  payment: 'Payments and subscriptions',
  integration: 'API and integration activity',
  administration: 'Administrative actions',
  ingestion: 'Ingestion and source provenance',
  abuse: 'Rate-limit and abuse signals',
};

export function categoryLabel(category: SecurityEventCategory): string {
  return CATEGORY_LABELS[category] ?? 'Other';
}

export const TRUST_LABELS: Record<SecurityEventTrust, string> = {
  authoritative: 'Authoritative',
  derived: 'Derived by OLAJI',
  reported: 'Reported',
};

export function trustLabel(trust: SecurityEventTrust): string {
  return TRUST_LABELS[trust] ?? 'Unknown';
}

export const LEVEL_LABELS: Record<RiskLevel, string> = {
  informational: 'Informational',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export function levelLabel(level: RiskLevel): string {
  return LEVEL_LABELS[level] ?? 'Unknown';
}

export const REVIEW_STATUS_LABELS: Record<RiskReviewStatus, string> = {
  open: 'Awaiting review',
  in_review: 'In review',
  confirmed: 'Confirmed',
  dismissed: 'Dismissed',
};

export function reviewStatusLabel(status: RiskReviewStatus): string {
  return REVIEW_STATUS_LABELS[status] ?? 'Unknown';
}

export const REVIEW_OUTCOME_LABELS: Record<RiskReviewOutcome, string> = {
  confirmed_violation: 'Confirmed policy violation',
  benign: 'Benign activity',
  insufficient_evidence: 'Insufficient evidence',
  duplicate: 'Duplicate finding',
  needs_investigation: 'Needs further investigation',
};

export function reviewOutcomeLabel(outcome: RiskReviewOutcome): string {
  return REVIEW_OUTCOME_LABELS[outcome] ?? 'Not recorded';
}

export const CASE_STATUS_LABELS: Record<SecurityCaseStatus, string> = {
  open: 'Open',
  triaged: 'Triaged',
  investigating: 'Investigating',
  resolved: 'Resolved',
  closed: 'Closed',
};

export function caseStatusLabel(status: SecurityCaseStatus): string {
  return CASE_STATUS_LABELS[status] ?? 'Unknown';
}

export const ALERT_STATE_LABELS: Record<SecurityAlertState, string> = {
  pending: 'Pending routing',
  ready: 'Ready for delivery',
  delivered: 'Delivered',
  acknowledged: 'Acknowledged',
  escalated: 'Escalated',
  resolved: 'Resolved',
  delivery_failed: 'Delivery failed',
  suppressed: 'Suppressed',
};

export function alertStateLabel(state: SecurityAlertState): string {
  return ALERT_STATE_LABELS[state] ?? 'Unknown';
}

export const ALERT_PRIORITY_LABELS: Record<SecurityAlertPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export function alertPriorityLabel(priority: SecurityAlertPriority): string {
  return ALERT_PRIORITY_LABELS[priority] ?? 'Unknown';
}

/** One line describing what a timeline entry records, in the reader's words. */
export const ALERT_ACTIVITY_LABELS: Record<SecurityAlertActivityKind, string> = {
  created: 'Alert raised',
  delivered: 'Delivered in-app',
  delivery_failed: 'Delivery failed',
  acknowledged: 'Acknowledged',
  assigned: 'Assigned',
  escalated: 'Escalated',
  resolved: 'Resolved',
  reopened: 'Reopened',
  suppressed: 'Suppressed',
  case_linked: 'Linked to a case',
  note: 'Note',
};

export function alertActivityLabel(kind: SecurityAlertActivityKind): string {
  return ALERT_ACTIVITY_LABELS[kind] ?? 'Update';
}

export const PROCESSING_STATUS_LABELS: Record<SecurityProcessingStatus, string> = {
  pending: 'Pending',
  processed: 'Processed',
  failed: 'Failed',
};

export function processingStatusLabel(status: SecurityProcessingStatus): string {
  return PROCESSING_STATUS_LABELS[status] ?? 'Unknown';
}

/** Dotted event types read as sentences in a table. */
export function eventTypeLabel(type: string): string {
  const [, ...rest] = type.split('.');
  const words = (rest.length > 0 ? rest.join(' ') : type).replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const RULE_KIND_LABELS: Record<'threshold' | 'baseline' | 'sequence', string> = {
  threshold: 'Absolute threshold',
  baseline: 'Baseline deviation',
  sequence: 'Repeated sequence',
};

export function ruleKindLabel(kind: 'threshold' | 'baseline' | 'sequence'): string {
  return RULE_KIND_LABELS[kind] ?? 'Rule';
}

/** Ordering for sorting findings by seriousness, most serious first. */
export const LEVEL_ORDER: Record<RiskLevel, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  informational: 4,
};
