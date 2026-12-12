/** Human labels for billing vocabulary. Raw keys never reach the interface. */
export const ENTITLEMENT_LABELS: Record<string, string> = {
  'opportunity.discovery': 'Search and browse every verified opportunity',
  'opportunity.search.basic': 'Search and filters',
  'workspace.personal': 'Personal workspace',
  'workspace.applications': 'Application workspace and tracking',
  'reminders.basic': 'Deadline reminders',
  'reminders.advanced': 'Advanced deadline reminders',
  'auriela.assistant': 'AURIELA funding assistant',
  'eligibility.explanations': 'Eligibility explanations',
  'matching.advanced': 'Advanced matching and filters',
  'applications.insights': 'Application organisation and insights',
  'organisation.seats': 'Team seats for your organisation',
  'organisation.shared_workspace': 'Shared workspace',
  'organisation.roles': 'Team roles and organisation pipeline',
  'organisation.pipeline': 'Organisation pipeline',
  'organisation.applications': 'Shared organisation applications',
  'organisation.reporting': 'Organisation reporting',
  'organisation.review_workflow': 'Application review workflow',
  'organisation.administration.advanced': 'Advanced administration',
  'organisation.reporting.advanced': 'Advanced organisation reporting',
  'audit.export': 'Audit log export',
  'institution.configuration': 'Institutional configuration',
  'provider.portal': 'Funding provider portal',
  'integration.api': 'API integration',
  'support.dedicated': 'Dedicated support',
};

export function entitlementLabel(key: string): string {
  return ENTITLEMENT_LABELS[key] ?? key.replace(/[._]/g, ' ');
}

export const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending payment',
  trialing: 'Trial',
  active: 'Active',
  past_due: 'Payment overdue',
  suspended: 'Suspended',
  cancelled: 'Ending at period end',
  expired: 'Ended',
};

export function subscriptionStatusLabel(status: string): string {
  return SUBSCRIPTION_STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

export const PLAN_LIMIT_LABELS: Record<string, string> = {
  savedOpportunities: 'Saved opportunities',
  activeApplications: 'Active applications',
  aurielaTurnsPerMonth: 'AURIELA turns per month',
  organisationSeats: 'Team seats',
};

export const USAGE_METRIC_LABELS: Record<string, string> = {
  saved_opportunities: 'Saved opportunities',
  active_applications: 'Active applications',
  auriela_turns: 'AURIELA turns',
  organisation_seats: 'Team seats',
};

export function limitLabel(key: string): string {
  return PLAN_LIMIT_LABELS[key] ?? key;
}

export function formatLimit(value: number | null | undefined): string {
  if (value === undefined) return 'Not included';
  if (value === null) return 'Unlimited';
  return String(value);
}

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  open: 'Awaiting payment',
  paid: 'Paid',
  void: 'Void',
  uncollectible: 'Uncollectible',
};

export const PAYMENT_ATTEMPT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  succeeded: 'Succeeded',
  failed: 'Failed',
  abandoned: 'Abandoned',
};
