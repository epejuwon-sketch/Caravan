import type { SecurityEventCategory, SecurityEventTrust } from '@/server/db/schema/enums';

/**
 * The OLAJI vocabulary.
 *
 * An event type is only admitted if it appears here, so a caller cannot invent
 * a category/type pair that the dashboard, retention rules or risk rules do not
 * understand. Adding a type is a deliberate act: it names the observation, the
 * module that owns it, and how long the record is kept.
 *
 * This file is the single source of truth for which categories exist, which
 * types each category may contain, how long an event is retained, and the
 * default trust classification for events of that category.
 */

export type CategoryDefinition = {
  readonly label: string;
  readonly description: string;
  /**
   * Days an event of this category is kept. Financial and administrative
   * evidence is kept longest because it may be needed to reconstruct a
   * decision; behavioural abuse signals are kept for the shortest time because
   * they are the most sensitive and the least useful once stale.
   */
  readonly retentionDays: number;
  readonly types: readonly string[];
};

export const SECURITY_EVENT_CATALOGUE = {
  identity: {
    label: 'Identity and authentication',
    description: 'Sign-in attempts, password changes and address verification.',
    retentionDays: 365,
    types: [
      'identity.registered',
      'identity.sign_in_failed',
      'identity.password_changed',
      'identity.password_reset_requested',
      'identity.password_reset_completed',
      'identity.email_verified',
      'identity.email_verification_requested',
      'identity.profile_updated',
    ],
  },
  session: {
    label: 'Sessions and access control',
    description: 'Session establishment and the access decisions that follow it.',
    retentionDays: 180,
    types: ['session.sign_in_succeeded'],
  },
  account: {
    label: 'Account and organisation changes',
    description: 'Membership, role and ownership changes that move access between people.',
    retentionDays: 365,
    types: [
      'account.status_changed',
      'account.deactivated',
      'account.organisation_created',
      'account.organisation_updated',
      'account.member_left',
      'account.member_role_changed',
      'account.member_removed',
      'account.ownership_transferred',
      'account.invitation_created',
      'account.invitation_accepted',
      'account.invitation_declined',
      'account.invitation_revoked',
    ],
  },
  application: {
    label: 'Application integrity',
    description: 'Applications and internal reviews of them.',
    retentionDays: 365,
    types: [
      'application.created',
      'application.deleted',
      'application.status_changed',
      'application.review_completed',
      'application.review_reopened',
      'application.reviewer_assigned',
      'application.reviewer_removed',
      'application.information_requested',
    ],
  },
  opportunity: {
    label: 'Opportunity and provider integrity',
    description: 'Publication, verification and withdrawal of funding records.',
    retentionDays: 365,
    types: [
      'opportunity.created',
      'opportunity.published',
      'opportunity.submitted',
      'opportunity.verified',
      'opportunity.revalidation_due',
      'opportunity.expired',
      'opportunity.withdrawn',
      'opportunity.rejected',
      'opportunity.provider_verification_submitted',
      'opportunity.programme_created',
      'opportunity.programme_submitted',
      'opportunity.programme_withdrawn',
    ],
  },
  document: {
    label: 'Document security',
    description: 'Uploads, changes and deletions of applicant documents.',
    retentionDays: 365,
    types: [
      'document.uploaded',
      'document.updated',
      'document.deleted',
      'document.archived',
      'document.linked',
      'document.access_denied',
    ],
  },
  payment: {
    label: 'Payments and subscriptions',
    description: 'Verified payments, failed checkouts and refused webhooks.',
    retentionDays: 730,
    types: [
      'payment.verified',
      'payment.checkout_started',
      'payment.checkout_failed',
      'payment.webhook_rejected',
      'payment.subscription_plan_change_scheduled',
      'payment.subscription_cancellation_reverted',
    ],
  },
  integration: {
    label: 'API and integration activity',
    description: 'Machine access through the integration boundary.',
    retentionDays: 365,
    types: [
      'integration.request_denied',
      'integration.action_failed',
      'integration.action_tampered',
      'integration.action_rejected_by_agent',
      'integration.action_proposed',
      'integration.action_executed',
      'integration.client_created',
      'integration.client_suspended',
      'integration.client_resumed',
      'integration.client_revoked',
      'integration.token_revoked',
      'integration.auriela_request_failed',
    ],
  },
  administration: {
    label: 'Administrative actions',
    description: 'Staff actions that change platform state or read sensitive records.',
    retentionDays: 730,
    types: [
      'administration.platform_role_changed',
      'administration.organisation_viewed',
      'administration.analytics_exported',
      'administration.maintenance_completed',
      'administration.partner_grant_created',
      'administration.partner_grant_revoked',
    ],
  },
  ingestion: {
    label: 'Ingestion and source provenance',
    description: 'Source runs, candidate decisions and provenance checks.',
    retentionDays: 365,
    types: [
      'ingestion.job_failed',
      'ingestion.candidate_promoted',
      'ingestion.candidate_rejected',
      'ingestion.candidate_merged',
      'ingestion.source_created',
      'ingestion.source_verified',
    ],
  },
  abuse: {
    label: 'Rate-limit and abuse signals',
    description: 'Deterministic pressure signals. Never proof of intent on their own.',
    retentionDays: 180,
    types: [
      'abuse.observation_pressure',
      'abuse.behavioural_deviation',
      'abuse.auriela_rate_limited',
    ],
  },
} as const satisfies Record<SecurityEventCategory, CategoryDefinition>;

export const SECURITY_EVENT_CATEGORIES = Object.keys(
  SECURITY_EVENT_CATALOGUE,
) as SecurityEventCategory[];

export function categoryDefinition(category: SecurityEventCategory): CategoryDefinition {
  return SECURITY_EVENT_CATALOGUE[category];
}

export function isKnownEventType(category: SecurityEventCategory, type: string): boolean {
  return (SECURITY_EVENT_CATALOGUE[category].types as readonly string[]).includes(type);
}

export function retentionDaysFor(category: SecurityEventCategory): number {
  return SECURITY_EVENT_CATALOGUE[category].retentionDays;
}

/** Every admitted type, for documentation and for tests that police the vocabulary. */
export const SECURITY_EVENT_TYPES: readonly string[] = SECURITY_EVENT_CATEGORIES.flatMap(
  (category) => SECURITY_EVENT_CATALOGUE[category].types,
);

/** Categories whose events may only ever be produced by OLAJI's own evaluation. */
export const DERIVED_ONLY_CATEGORIES: readonly SecurityEventCategory[] = ['abuse'];

export const DEFAULT_TRUST: SecurityEventTrust = 'authoritative';

/** Bounds mirrored by database constraints; checked here for a useful error. */
export const EVENT_LIMITS = {
  metadataBytes: 8 * 1024,
  metadataDepth: 3,
  maxStringLength: 500,
  maxArrayItems: 20,
  eventKeyLength: 200,
  typeLength: 100,
  sourceModuleLength: 60,
} as const;
