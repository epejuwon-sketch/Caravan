import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  actorType,
  riskLevel,
  riskReviewOutcome,
  riskReviewStatus,
  securityAlertActivityKind,
  securityAlertPriority,
  securityAlertState,
  securityCaseActivityKind,
  securityCaseStatus,
  securityEventCategory,
  securityEventTrust,
  securityPolicyStatus,
  securityProcessingStatus,
  type RiskLevel,
  type RiskReviewStatus,
  type SecurityCaseStatus,
  type SecurityEventCategory,
  type SecurityEventTrust,
  type SecurityPolicyStatus,
  type SecurityProcessingStatus,
} from './enums';
import { integrationClients } from './integration';
import { organisations, users } from './identity';

/**
 * OLAJI security intelligence storage.
 *
 * These tables record *what was observed*, never what was concluded about a
 * person. A finding is a reviewable claim with named evidence, a severity, a
 * confidence and the policy version that produced it. Nothing here grants or
 * removes access: CARAVAN's own permission checks remain the only authority on
 * what an actor may do.
 *
 * No column in this file may hold a password, session token, API credential,
 * payment secret or document content. `metadata` is bounded and sanitised on
 * the way in (see modules/olaji/events.ts).
 */

export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * Caller-supplied idempotency key. Redelivery of the same observation must
     * not create a second row, so ingestion inserts on conflict do nothing and
     * reports whether it actually wrote.
     */
    eventKey: text('event_key').notNull(),
    schemaVersion: smallint('schema_version').notNull().default(1),
    category: securityEventCategory('category').notNull(),
    /** Dotted, lowercase, from the OLAJI catalogue. Unknown types are refused. */
    type: text('type').notNull(),
    /** When the observation happened, as reported by the source module. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    /** Server clock at write time. Never trusted from the caller. */
    ingestedAt: timestamp('ingested_at', { withTimezone: true }).notNull().defaultNow(),
    actorType: actorType('actor_type').notNull().default('system'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorIntegrationId: uuid('actor_integration_id').references(() => integrationClients.id, {
      onDelete: 'set null',
    }),
    targetType: text('target_type'),
    /** Deliberately not a foreign key: the target may be any entity type. */
    targetId: uuid('target_id'),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    sourceModule: text('source_module').notNull(),
    /** Correlates every event produced by one request or job. */
    requestId: text('request_id'),
    /** Salted hash, as elsewhere in CARAVAN. Raw addresses are never stored. */
    ipHash: text('ip_hash'),
    trust: securityEventTrust('trust').notNull().default('authoritative'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Set at write time from the category's retention rule; the purge uses it. */
    retainUntil: timestamp('retain_until', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_events_event_key_key').on(t.eventKey),
    index('security_events_category_time_idx').on(t.category, t.occurredAt),
    index('security_events_occurred_idx').on(t.occurredAt),
    index('security_events_actor_idx').on(t.actorUserId, t.occurredAt),
    index('security_events_organisation_idx').on(t.organisationId, t.occurredAt),
    index('security_events_target_idx').on(t.targetType, t.targetId),
    index('security_events_retention_idx').on(t.retainUntil),
    check('security_events_event_key_length', sql`length(${t.eventKey}) between 8 and 200`),
    check(
      'security_events_type_format',
      sql`${t.type} ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' and length(${t.type}) <= 100`,
    ),
    check(
      'security_events_source_format',
      sql`${t.sourceModule} ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)*$' and length(${t.sourceModule}) <= 60`,
    ),
    check(
      'security_events_target_type_format',
      sql`${t.targetType} is null or (${t.targetType} ~ '^[a-z][a-z0-9_]*$' and length(${t.targetType}) <= 60)`,
    ),
    check(
      'security_events_request_id_format',
      sql`${t.requestId} is null or (${t.requestId} ~ '^[A-Za-z0-9._:-]{8,128}$')`,
    ),
    check('security_events_metadata_bounded', sql`octet_length(${t.metadata}::text) <= 8192`),
    check('security_events_schema_version_positive', sql`${t.schemaVersion} >= 1`),
    check('security_events_retention_after_occurrence', sql`${t.retainUntil} > ${t.occurredAt}`),
  ],
);

/**
 * One row per stored event, tracking whether OLAJI finished looking at it.
 *
 * Kept separate from the event so a processing failure can be retried and
 * counted without rewriting the evidence. The row is created in the same
 * transaction as the event, so an event is never orphaned from its state.
 */
export const securityEventProcessing = pgTable(
  'security_event_processing',
  {
    eventId: uuid('event_id')
      .primaryKey()
      .references(() => securityEvents.id, { onDelete: 'cascade' }),
    status: securityProcessingStatus('status').notNull().default('pending'),
    attempts: smallint('attempts').notNull().default(0),
    /** A short diagnostic. Must not contain payloads; validated on write. */
    lastError: text('last_error'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('security_event_processing_status_idx').on(t.status, t.updatedAt),
    check('security_event_processing_attempts_bounds', sql`${t.attempts} between 0 and 100`),
    check(
      'security_event_processing_error_length',
      sql`${t.lastError} is null or length(${t.lastError}) <= 500`,
    ),
  ],
);

/**
 * Investigation case foundation. A case gathers findings for one enquiry and
 * records who is responsible. Workflow beyond creation belongs to the incident
 * response milestone; nothing here can restrict an account.
 */
export const securityCases = pgTable(
  'security_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Human reference shown to staff, e.g. OLAJI-000123. */
    reference: text('reference').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    status: securityCaseStatus('status').notNull().default('open'),
    severity: riskLevel('severity').notNull().default('informational'),
    openedByUserId: uuid('opened_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set when the case is resolved or closed; cleared if it is reopened. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    /** Required before a case may be resolved or closed. */
    resolution: text('resolution'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_cases_reference_key').on(t.reference),
    index('security_cases_status_idx').on(t.status, t.openedAt),
    index('security_cases_assignee_idx').on(t.assignedToUserId, t.status),
    check('security_cases_reference_format', sql`${t.reference} ~ '^OLAJI-[0-9]{6,}$'`),
    check('security_cases_title_length', sql`length(${t.title}) between 3 and 200`),
    check(
      'security_cases_summary_length',
      sql`${t.summary} is null or length(${t.summary}) <= 4000`,
    ),
    check(
      'security_cases_closure_consistency',
      sql`(${t.status} in ('resolved', 'closed') and ${t.closedAt} is not null)
        or (${t.status} not in ('resolved', 'closed') and ${t.closedAt} is null)`,
    ),
    check(
      'security_cases_resolution_required',
      sql`${t.status} not in ('resolved', 'closed') or ${t.resolution} is not null`,
    ),
    check(
      'security_cases_resolution_length',
      sql`${t.resolution} is null or length(${t.resolution}) between 10 and 4000`,
    ),
    check(
      'security_cases_assignment_consistency',
      sql`(${t.assignedToUserId} is null and ${t.assignedAt} is null)
        or (${t.assignedToUserId} is not null and ${t.assignedAt} is not null)`,
    ),
  ],
);

/**
 * The investigation timeline. One row per state change, note or finding link.
 *
 * A case is only defensible if the record shows who moved it, when, from what
 * to what, and why. Free-text notes live here too, so a reviewer reads one
 * ordered account rather than assembling it from three places. Notes are never
 * shown to the subject of a case or to anyone outside platform security.
 */
export const securityCaseActivity = pgTable(
  'security_case_activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => securityCases.id, { onDelete: 'cascade' }),
    kind: securityCaseActivityKind('kind').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    fromStatus: securityCaseStatus('from_status'),
    toStatus: securityCaseStatus('to_status'),
    /** Required for every kind except a plain note. */
    note: text('note'),
    /** Structured detail (severity before/after, assignee, finding id). Bounded. */
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('security_case_activity_case_idx').on(t.caseId, t.createdAt),
    check(
      'security_case_activity_note_length',
      sql`${t.note} is null or length(${t.note}) <= 4000`,
    ),
    check(
      'security_case_activity_status_pair',
      sql`(${t.kind} in ('status_change', 'resolution')
          and ${t.fromStatus} is not null and ${t.toStatus} is not null)
        or (${t.kind} not in ('status_change', 'resolution')
          and ${t.fromStatus} is null and ${t.toStatus} is null)`,
    ),
    check(
      'security_case_activity_metadata_bounded',
      sql`octet_length(${t.metadata}::text) <= 4096`,
    ),
  ],
);

export const riskFindings = pgTable(
  'risk_findings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Idempotency key: the same rule over the same window writes one finding. */
    findingKey: text('finding_key').notNull(),
    /** The event that triggered evaluation. Null once retention removes it. */
    eventId: uuid('event_id').references(() => securityEvents.id, { onDelete: 'set null' }),
    /** From the signal registry in modules/olaji/risk.ts. */
    signalType: text('signal_type').notNull(),
    level: riskLevel('level').notNull(),
    /** 1-5: potential impact. */
    severity: smallint('severity').notNull(),
    /** 0-100: how sure the rule is. Kept separate from severity on purpose. */
    confidence: smallint('confidence').notNull(),
    /** Required. A finding nobody can explain is not reviewable. */
    explanation: text('explanation').notNull(),
    subjectUserId: uuid('subject_user_id').references(() => users.id, { onDelete: 'set null' }),
    subjectOrganisationId: uuid('subject_organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    subjectIntegrationId: uuid('subject_integration_id').references(() => integrationClients.id, {
      onDelete: 'set null',
    }),
    /** Which policy produced this, and which version of it. */
    policyKey: text('policy_key').notNull(),
    policyVersion: integer('policy_version').notNull(),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).notNull(),
    reviewStatus: riskReviewStatus('review_status').notNull().default('open'),
    /** Why the review closed, when the reviewer recorded a reason. Nullable so a
     * finding that is simply being read is neither confirmed nor dismissed. */
    reviewOutcome: riskReviewOutcome('review_outcome'),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    caseId: uuid('case_id').references(() => securityCases.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('risk_findings_finding_key_key').on(t.findingKey),
    index('risk_findings_level_idx').on(t.level, t.createdAt),
    index('risk_findings_review_idx').on(t.reviewStatus, t.createdAt),
    index('risk_findings_outcome_idx').on(t.reviewOutcome, t.createdAt),
    index('risk_findings_subject_user_idx').on(t.subjectUserId, t.createdAt),
    index('risk_findings_subject_organisation_idx').on(t.subjectOrganisationId, t.createdAt),
    index('risk_findings_case_idx').on(t.caseId),
    check('risk_findings_severity_bounds', sql`${t.severity} between 1 and 5`),
    check('risk_findings_confidence_bounds', sql`${t.confidence} between 0 and 100`),
    check('risk_findings_explanation_length', sql`length(${t.explanation}) between 20 and 2000`),
    check(
      'risk_findings_signal_format',
      sql`${t.signalType} ~ '^[a-z][a-z0-9_]*$' and length(${t.signalType}) <= 80`,
    ),
    check(
      'risk_findings_policy_key_format',
      sql`${t.policyKey} ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' and length(${t.policyKey}) <= 100`,
    ),
    check('risk_findings_policy_version_positive', sql`${t.policyVersion} >= 1`),
    check(
      'risk_findings_review_consistency',
      sql`(${t.reviewStatus} = 'open' and ${t.reviewedAt} is null)
        or (${t.reviewStatus} <> 'open' and ${t.reviewedAt} is not null)`,
    ),
    check(
      'risk_findings_review_note_length',
      sql`${t.reviewNote} is null or length(${t.reviewNote}) <= 1000`,
    ),
    // An outcome is a conclusion, so it cannot disagree with the workflow state
    // it was recorded under.
    check(
      'risk_findings_outcome_consistency',
      sql`${t.reviewOutcome} is null
        or (${t.reviewOutcome} = 'needs_investigation' and ${t.reviewStatus} = 'in_review')
        or (${t.reviewOutcome} = 'confirmed_violation' and ${t.reviewStatus} = 'confirmed')
        or (${t.reviewOutcome} in ('benign', 'duplicate', 'insufficient_evidence')
            and ${t.reviewStatus} = 'dismissed')`,
    ),
    // A finding names one subject. Two subjects would let one review decision
    // apply to a person and an organisation that the evidence never joined.
    check(
      'risk_findings_single_subject',
      sql`num_nonnulls(${t.subjectUserId}, ${t.subjectOrganisationId}, ${t.subjectIntegrationId}) <= 1`,
    ),
  ],
);

/**
 * The events a finding rests on. Referenced by id so a reviewer can open the
 * evidence and see exactly what happened, rather than trusting a summary.
 */
export const riskFindingEvidence = pgTable(
  'risk_finding_evidence',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    findingId: uuid('finding_id')
      .notNull()
      .references(() => riskFindings.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => securityEvents.id, { onDelete: 'cascade' }),
    /** Why this event is evidence, in the reviewer's language. */
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('risk_finding_evidence_pair_key').on(t.findingId, t.eventId),
    index('risk_finding_evidence_event_idx').on(t.eventId),
    check('risk_finding_evidence_note_length', sql`${t.note} is null or length(${t.note}) <= 300`),
  ],
);

/**
 * Versioned policy documents. A finding names the policy and version that
 * produced it, so a later change of threshold does not rewrite history.
 *
 * The `definition` column holds rule parameters only. It cannot name a user, and
 * it cannot grant an outcome the policy interface does not define.
 */
export const securityPolicies = pgTable(
  'security_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull(),
    version: integer('version').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: securityPolicyStatus('status').notNull().default('draft'),
    definition: jsonb('definition')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Whether this policy may ever restrict an operation. Off by default. */
    mayRestrict: boolean('may_restrict').notNull().default(false),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('security_policies_key_version_key').on(t.key, t.version),
    index('security_policies_status_idx').on(t.status),
    check(
      'security_policies_key_format',
      sql`${t.key} ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' and length(${t.key}) <= 100`,
    ),
    check('security_policies_version_positive', sql`${t.version} >= 1`),
    check('security_policies_definition_bounded', sql`octet_length(${t.definition}::text) <= 8192`),
    check(
      'security_policies_activation_consistency',
      sql`${t.status} = 'draft' or ${t.activatedAt} is not null`,
    ),
  ],
);
/**
 * An operational alert: the record that a finding was routed to people.
 *
 * This is deliberately not a row in `notifications`. A notification is one
 * recipient's inbox entry with a read flag; an alert has a lifecycle (routed,
 * delivered, acknowledged, escalated, resolved), an owner, delivery attempts, an
 * escalation count and a written resolution. Storing that in the inbox would
 * mean re-deriving state from many rows that the recipient may delete or mark
 * read, and it could not express "delivery failed" or "nobody acknowledged this".
 * The inbox stays the delivery channel: one alert writes one notification per
 * authorised recipient, and both point at each other.
 *
 * One alert per finding (`finding_id` is unique), so re-running evaluation can
 * never produce a second alert for the same observation.
 */
export const securityAlerts = pgTable(
  'security_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Human reference, e.g. ALERT-000123. */
    reference: text('reference').notNull(),
    findingId: uuid('finding_id')
      .notNull()
      .references(() => riskFindings.id, { onDelete: 'cascade' }),
    /** Set when the alert is linked to an enquiry, by a person or by opening a case. */
    caseId: uuid('case_id').references(() => securityCases.id, { onDelete: 'set null' }),
    signalType: text('signal_type').notNull(),
    category: securityEventCategory('category').notNull(),
    /** Snapshot of the finding, so the alert reads correctly after a review. */
    level: riskLevel('level').notNull(),
    severity: smallint('severity').notNull(),
    confidence: smallint('confidence').notNull(),
    priority: securityAlertPriority('priority').notNull(),
    state: securityAlertState('state').notNull().default('pending'),
    /** The routing rule that chose the priority, and the sentence explaining it. */
    routingPolicyKey: text('routing_policy_key').notNull(),
    routingPolicyVersion: integer('routing_policy_version').notNull(),
    routingExplanation: text('routing_explanation').notNull(),
    /** How many people the last delivery reached. */
    recipientCount: smallint('recipient_count').notNull().default(0),
    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    acknowledgedByUserId: uuid('acknowledged_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    /** Bounded: automatic escalation happens at most once per alert. */
    escalationCount: smallint('escalation_count').notNull().default(0),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolution: text('resolution'),
    suppressionReason: text('suppression_reason'),
    deliveryAttempts: smallint('delivery_attempts').notNull().default(0),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    lastDeliveryError: text('last_delivery_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_alerts_reference_key').on(t.reference),
    uniqueIndex('security_alerts_finding_key').on(t.findingId),
    index('security_alerts_state_idx').on(t.state, t.createdAt),
    index('security_alerts_priority_idx').on(t.priority, t.state),
    index('security_alerts_assignee_idx').on(t.assignedToUserId, t.state),
    index('security_alerts_case_idx').on(t.caseId),
    check('security_alerts_reference_format', sql`${t.reference} ~ '^ALERT-[0-9]{6,}$'`),
    check(
      'security_alerts_signal_format',
      sql`${t.signalType} ~ '^[a-z][a-z0-9_]*$' and length(${t.signalType}) <= 80`,
    ),
    check('security_alerts_severity_bounds', sql`${t.severity} between 1 and 5`),
    check('security_alerts_confidence_bounds', sql`${t.confidence} between 0 and 100`),
    check('security_alerts_escalation_bounds', sql`${t.escalationCount} between 0 and 5`),
    check('security_alerts_delivery_bounds', sql`${t.deliveryAttempts} between 0 and 20`),
    check(
      'security_alerts_routing_explanation_length',
      sql`length(${t.routingExplanation}) between 20 and 2000`,
    ),
    check(
      'security_alerts_resolution_consistency',
      sql`(${t.state} = 'resolved' and ${t.resolvedAt} is not null and ${t.resolution} is not null)
        or (${t.state} <> 'resolved' and ${t.resolvedAt} is null and ${t.resolution} is null)`,
    ),
    check(
      'security_alerts_suppression_consistency',
      sql`(${t.state} = 'suppressed' and ${t.suppressionReason} is not null)
        or (${t.state} <> 'suppressed' and ${t.suppressionReason} is null)`,
    ),
    check(
      'security_alerts_resolution_length',
      sql`${t.resolution} is null or length(${t.resolution}) between 10 and 2000`,
    ),
    check(
      'security_alerts_suppression_length',
      sql`${t.suppressionReason} is null or length(${t.suppressionReason}) between 10 and 1000`,
    ),
    check(
      'security_alerts_acknowledgement_consistency',
      sql`(${t.acknowledgedAt} is null and ${t.acknowledgedByUserId} is null)
        or (${t.acknowledgedAt} is not null and ${t.acknowledgedByUserId} is not null)`,
    ),
    check(
      'security_alerts_escalation_consistency',
      sql`(${t.escalationCount} = 0 and ${t.escalatedAt} is null)
        or (${t.escalationCount} > 0 and ${t.escalatedAt} is not null)`,
    ),
    check(
      'security_alerts_delivery_consistency',
      sql`${t.deliveredAt} is null or ${t.deliveredAt} >= ${t.createdAt}`,
    ),
  ],
);

/**
 * The alert timeline: routing, delivery attempts and outcomes, acknowledgement,
 * assignment, escalation, resolution, reopening and notes, in one ordered
 * account. Delivery history lives here rather than in a separate attempts table
 * because every attempt is a fact about this alert with an actor (the system)
 * and a reason, which is exactly what a timeline row is.
 */
export const securityAlertActivity = pgTable(
  'security_alert_activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    alertId: uuid('alert_id')
      .notNull()
      .references(() => securityAlerts.id, { onDelete: 'cascade' }),
    kind: securityAlertActivityKind('kind').notNull(),
    /** Null for system actions such as delivery and automatic escalation. */
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    /** Attempt number, recipients, previous priority. Bounded. */
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('security_alert_activity_alert_idx').on(t.alertId, t.createdAt),
    check(
      'security_alert_activity_note_length',
      sql`${t.note} is null or length(${t.note}) <= 2000`,
    ),
    check(
      'security_alert_activity_metadata_bounded',
      sql`octet_length(${t.metadata}::text) <= 4096`,
    ),
  ],
);

/**
 * Operator overrides for rule state.
 *
 * Rules themselves live in code, with their thresholds, windows and evidence
 * requirements fixed by the release that shipped them. The one runtime change
 * an administrator may make is to stop a rule from running: pausing a rule that
 * is producing noise is a safe, reversible act, while editing its thresholds at
 * runtime would let a change bypass review and the audit trail. Every row keeps
 * the reason and the person, and every change is also written to the audit
 * trail with its previous state.
 *
 * A key that is absent here is enabled. Absence is the normal case, so the
 * evaluation path reads one small table rather than a row per rule.
 */
export const securityRuleSettings = pgTable(
  'security_rule_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /** Why the rule was last paused or resumed. Required, and shown to readers. */
    reason: text('reason').notNull(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_rule_settings_key_key').on(t.key),
    check(
      'security_rule_settings_key_format',
      sql`${t.key} ~ '^[a-z][a-z0-9]*([.][a-z0-9_]+)+$' and length(${t.key}) <= 100`,
    ),
    check('security_rule_settings_reason_length', sql`length(${t.reason}) between 10 and 500`),
  ],
);

export type SecurityEvent = typeof securityEvents.$inferSelect;
export type SecurityEventInsert = typeof securityEvents.$inferInsert;
export type SecurityEventProcessing = typeof securityEventProcessing.$inferSelect;
export type RiskFinding = typeof riskFindings.$inferSelect;
export type RiskFindingEvidence = typeof riskFindingEvidence.$inferSelect;
export type SecurityPolicy = typeof securityPolicies.$inferSelect;
export type SecurityRuleSetting = typeof securityRuleSettings.$inferSelect;
export type SecurityCase = typeof securityCases.$inferSelect;
export type SecurityCaseActivity = typeof securityCaseActivity.$inferSelect;
export type SecurityAlert = typeof securityAlerts.$inferSelect;
export type SecurityAlertActivity = typeof securityAlertActivity.$inferSelect;
export type {
  RiskLevel,
  RiskReviewStatus,
  SecurityCaseStatus,
  SecurityEventCategory,
  SecurityEventTrust,
  SecurityPolicyStatus,
  SecurityProcessingStatus,
};
