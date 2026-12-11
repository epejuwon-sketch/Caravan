import { and, asc, eq, gte, inArray, notExists, sql } from 'drizzle-orm';
import { auditEvents, securityEvents } from '@/server/db/schema';
import type { SecurityEventCategory, SecurityEventTrust } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { recordSecurityEvents, type BatchIntakeReport } from './events';

/**
 * OLAJI consumes CARAVAN's existing audit stream.
 *
 * CARAVAN already records who did what, to which record, from which salted IP
 * hash, in one transactional audit trail. Re-emitting those facts at every call
 * site would create two records of one action that can disagree, so OLAJI reads
 * the trail instead and translates the security-relevant subset into its own
 * vocabulary.
 *
 * Consequences worth stating plainly:
 * - The audit trail stays the system of record. OLAJI never writes to it here.
 * - Translation is a filter, not a copy: an action with no security meaning
 *   (a taxonomy edit, say) produces no security event.
 * - Re-reading a window is safe. The event key is derived from the audit row id,
 *   so a second pass inserts nothing.
 * - Trust is `authoritative` only because the source is CARAVAN's own trail. An
 *   event that arrives from anywhere else must be marked `reported`.
 */

type Mapping = { category: SecurityEventCategory; type: string; trust?: SecurityEventTrust };

/**
 * The translation table. Every entry names a real audit action in this
 * codebase; an action absent from this table is deliberately not a security
 * event. Grouped by the module that owns the action.
 */
export const AUDIT_EVENT_MAP: Readonly<Record<string, Mapping>> = {
  // Identity and sessions
  'identity.register': { category: 'identity', type: 'identity.registered' },
  'identity.sign_in': { category: 'session', type: 'session.sign_in_succeeded' },
  'identity.sign_in.failed': { category: 'identity', type: 'identity.sign_in_failed' },
  'identity.password_changed': { category: 'identity', type: 'identity.password_changed' },
  'identity.password_reset_requested': {
    category: 'identity',
    type: 'identity.password_reset_requested',
  },
  'identity.password_reset_completed': {
    category: 'identity',
    type: 'identity.password_reset_completed',
  },
  'identity.email_verified': { category: 'identity', type: 'identity.email_verified' },
  'identity.email_verification_requested': {
    category: 'identity',
    type: 'identity.email_verification_requested',
  },
  'identity.profile_updated': { category: 'identity', type: 'identity.profile_updated' },

  // Account and organisation access
  'identity.account_status_changed': { category: 'account', type: 'account.status_changed' },
  'identity.account_deactivated': { category: 'account', type: 'account.deactivated' },
  'organisation.created': { category: 'account', type: 'account.organisation_created' },
  'organisation.updated': { category: 'account', type: 'account.organisation_updated' },
  'organisation.member_left': { category: 'account', type: 'account.member_left' },
  'organisation.member_role_changed': {
    category: 'account',
    type: 'account.member_role_changed',
  },
  'organisation.member_removed': { category: 'account', type: 'account.member_removed' },
  'organisation.ownership_transferred': {
    category: 'account',
    type: 'account.ownership_transferred',
  },
  'organisation.invitation_created': {
    category: 'account',
    type: 'account.invitation_created',
  },
  'organisation.invitation_accepted': {
    category: 'account',
    type: 'account.invitation_accepted',
  },
  'organisation.invitation_declined': {
    category: 'account',
    type: 'account.invitation_declined',
  },
  'organisation.invitation_revoked': { category: 'account', type: 'account.invitation_revoked' },

  // Applications and reviews
  'application.created': { category: 'application', type: 'application.created' },
  'application.deleted': { category: 'application', type: 'application.deleted' },
  'application.status_changed': {
    category: 'application',
    type: 'application.status_changed',
  },
  'review.completed': { category: 'application', type: 'application.review_completed' },
  'review.reopened': { category: 'application', type: 'application.review_reopened' },
  'review.reviewer_assigned': {
    category: 'application',
    type: 'application.reviewer_assigned',
  },
  'review.reviewer_removed': {
    category: 'application',
    type: 'application.reviewer_removed',
  },
  'review.information_requested': {
    category: 'application',
    type: 'application.information_requested',
  },

  // Opportunity and provider integrity
  'opportunity.created': { category: 'opportunity', type: 'opportunity.created' },
  'opportunity.published': { category: 'opportunity', type: 'opportunity.published' },
  'opportunity.submitted': { category: 'opportunity', type: 'opportunity.submitted' },
  'opportunity.revalidation_due': {
    category: 'opportunity',
    type: 'opportunity.revalidation_due',
  },
  'opportunity.expired': { category: 'opportunity', type: 'opportunity.expired' },
  'opportunity.verified': { category: 'opportunity', type: 'opportunity.verified' },
  'opportunity.withdrawn': { category: 'opportunity', type: 'opportunity.withdrawn' },
  'opportunity.rejected': { category: 'opportunity', type: 'opportunity.rejected' },
  'provider.verification.submitted': {
    category: 'opportunity',
    type: 'opportunity.provider_verification_submitted',
  },
  'provider.programme.created': {
    category: 'opportunity',
    type: 'opportunity.programme_created',
  },
  'provider.programme.submitted': {
    category: 'opportunity',
    type: 'opportunity.programme_submitted',
  },
  'provider.programme.withdrawn': {
    category: 'opportunity',
    type: 'opportunity.programme_withdrawn',
  },

  // Documents
  'document.uploaded': { category: 'document', type: 'document.uploaded' },
  'document.updated': { category: 'document', type: 'document.updated' },
  'document.deleted': { category: 'document', type: 'document.deleted' },
  'document.archived': { category: 'document', type: 'document.archived' },
  'document.linked': { category: 'document', type: 'document.linked' },
  // Written by the download route itself when a live document is refused.
  'document.access_denied': { category: 'document', type: 'document.access_denied' },

  // Payments
  'billing.payment.verified': { category: 'payment', type: 'payment.verified' },
  'billing.checkout.started': { category: 'payment', type: 'payment.checkout_started' },
  'billing.checkout.failed': { category: 'payment', type: 'payment.checkout_failed' },
  'billing.webhook.rejected': { category: 'payment', type: 'payment.webhook_rejected' },
  'billing.subscription.plan_change_scheduled': {
    category: 'payment',
    type: 'payment.subscription_plan_change_scheduled',
  },
  'billing.subscription.cancellation_reverted': {
    category: 'payment',
    type: 'payment.subscription_cancellation_reverted',
  },

  // Integration boundary
  'integration.request.denied': { category: 'integration', type: 'integration.request_denied' },
  'integration.action.failed': { category: 'integration', type: 'integration.action_failed' },
  'integration.action.tampered': { category: 'integration', type: 'integration.action_tampered' },
  'integration.action.rejected_agent': {
    category: 'integration',
    type: 'integration.action_rejected_by_agent',
  },
  'integration.action.proposed': { category: 'integration', type: 'integration.action_proposed' },
  'integration.action.executed': { category: 'integration', type: 'integration.action_executed' },
  'integration.client.created': { category: 'integration', type: 'integration.client_created' },
  'integration.client.resumed': { category: 'integration', type: 'integration.client_resumed' },
  'integration.client.suspended': {
    category: 'integration',
    type: 'integration.client_suspended',
  },
  'integration.client.revoked': { category: 'integration', type: 'integration.client_revoked' },
  'integration.token.revoked': { category: 'integration', type: 'integration.token_revoked' },
  'auriela.request_failed': {
    category: 'integration',
    type: 'integration.auriela_request_failed',
  },
  'auriela.rate_limited': { category: 'abuse', type: 'abuse.auriela_rate_limited' },

  // Administration
  'identity.platform_role_changed': {
    category: 'administration',
    type: 'administration.platform_role_changed',
  },
  'admin.organisation_viewed': {
    category: 'administration',
    type: 'administration.organisation_viewed',
  },
  'analytics.export': {
    category: 'administration',
    type: 'administration.analytics_exported',
  },
  'maintenance.completed': {
    category: 'administration',
    type: 'administration.maintenance_completed',
  },
  'partner.grant.created': {
    category: 'administration',
    type: 'administration.partner_grant_created',
  },
  'partner.grant.revoked': {
    category: 'administration',
    type: 'administration.partner_grant_revoked',
  },

  // Ingestion and provenance
  'ingestion.job_failed': { category: 'ingestion', type: 'ingestion.job_failed' },
  'ingestion.candidate_promoted': { category: 'ingestion', type: 'ingestion.candidate_promoted' },
  'ingestion.candidate_rejected': { category: 'ingestion', type: 'ingestion.candidate_rejected' },
  'ingestion.candidate_merged': { category: 'ingestion', type: 'ingestion.candidate_merged' },
  'source.created': { category: 'ingestion', type: 'ingestion.source_created' },
  'source.verified': { category: 'ingestion', type: 'ingestion.source_verified' },
};

export const AUDIT_MAPPED_ACTIONS = Object.keys(AUDIT_EVENT_MAP);

/** The event key for an audit row. Stable, so redelivery cannot duplicate. */
export function auditEventKey(auditId: string): string {
  return `audit:${auditId}`;
}

export type AuditSyncOptions = {
  /** Only audit rows created at or after this instant are considered. */
  since?: Date;
  limit?: number;
  now?: Date;
};

export type AuditSyncReport = BatchIntakeReport & {
  /** Mapped audit rows read in this pass. Unmapped actions are filtered in SQL. */
  scanned: number;
  since: string;
};

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_LIMIT = 500;

/**
 * Translates recent audit rows into security events.
 *
 * The default window is a day, and the work is idempotent, so running this on a
 * schedule that overlaps is the intended mode: an overlap costs a duplicate
 * check, while a gap would lose evidence. A wider `since` is how an operator
 * backfills deliberately.
 *
 * The scan is bounded, so it must read rows it has not already translated —
 * ordering the same first N rows on every pass would starve every later row on
 * a busy trail, and new evidence would never be ingested. Rows already keyed in
 * `security_events` are filtered in SQL; the intake still counts a duplicate if
 * another pass wins the race between the scan and the insert.
 */
export async function syncSecurityEventsFromAudit(
  db: AppDatabase,
  options: AuditSyncOptions = {},
): Promise<AuditSyncReport> {
  const now = options.now ?? new Date();
  const since = options.since ?? new Date(now.getTime() - DEFAULT_WINDOW_MS);
  const limit = Math.min(Math.max(options.limit ?? 500, 1), MAX_LIMIT);

  const rows = await db
    .select({
      id: auditEvents.id,
      actorType: auditEvents.actorType,
      actorUserId: auditEvents.actorUserId,
      actorIntegrationId: auditEvents.actorIntegrationId,
      action: auditEvents.action,
      entityType: auditEvents.entityType,
      entityId: auditEvents.entityId,
      organisationId: auditEvents.organisationId,
      metadata: auditEvents.metadata,
      ipHash: auditEvents.ipHash,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        gte(auditEvents.createdAt, since),
        // Only actions this adapter understands, filtered in SQL so a busy trail
        // is not paged through in memory. The list is code, never caller input.
        inArray(auditEvents.action, [...AUDIT_MAPPED_ACTIONS]),
        notExists(
          db
            .select({ one: sql`1` })
            .from(securityEvents)
            .where(eq(securityEvents.eventKey, sql`'audit:' || ${auditEvents.id}::text`)),
        ),
      ),
    )
    .orderBy(asc(auditEvents.createdAt))
    .limit(limit);

  const inputs = rows.flatMap((row) => {
    const mapping = AUDIT_EVENT_MAP[row.action];
    if (!mapping) return [];
    return [
      {
        eventKey: auditEventKey(row.id),
        category: mapping.category,
        type: mapping.type,
        occurredAt: row.createdAt,
        actorType: row.actorType,
        actorUserId: row.actorUserId,
        actorIntegrationId: row.actorIntegrationId,
        targetType: normaliseTargetType(row.entityType),
        targetId: row.entityId,
        organisationId: row.organisationId,
        sourceModule: 'audit',
        requestId: null,
        ipHash: row.ipHash,
        trust: mapping.trust ?? ('authoritative' as const),
        metadata: row.metadata,
      },
    ];
  });

  const report = await recordSecurityEvents(db, inputs, { now });

  return {
    ...report,
    scanned: rows.length,
    since: since.toISOString(),
  };
}

/** `entity_type` in the audit trail is free text; the schema wants a token. */
function normaliseTargetType(entityType: string): string | null {
  const token = entityType
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (token.length === 0) return null;
  return token.slice(0, 60);
}

/** Whether an audit row has already been translated. Used by tests and diagnostics. */
export async function auditEventAlreadyIngested(
  db: Pick<AppDatabase, 'select'>,
  auditId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(eq(securityEvents.eventKey, auditEventKey(auditId)))
    .limit(1);
  return Boolean(row);
}
