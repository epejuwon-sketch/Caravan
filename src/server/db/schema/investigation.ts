import { sql } from 'drizzle-orm';
import {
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
  securityCaseEscalationKind,
  securityCaseEscalationState,
  securityCaseRelationshipStatus,
  securityCaseRelationshipType,
  securitySlaPriority,
  securitySlaState,
  securitySlaTarget,
  securitySlaEventKind,
} from './enums';
import { users } from './identity';
import { securityCases } from './security';

/* ------------------------------------------------------------------ */
/* Cross-case investigation intelligence (OLAJI milestone 7)          */
/* ------------------------------------------------------------------ */

/**
 * A stated link between two investigation cases.
 *
 * `suggested` rows are produced by the deterministic correlation rules and are
 * inert: they appear in a review queue and change nothing. Only a person moves a
 * row to `confirmed`, and only a person withdraws one. Nothing here merges,
 * reopens or closes a case, and nothing here asserts that two subjects are the
 * same person or organisation — the rationale says what the evidence supports.
 *
 * The pair is stored in a canonical order (source < related) and the unique
 * index covers both the pair and the type, so the same link cannot exist twice
 * and cannot be recorded in both directions.
 */
export const securityCaseRelationships = pgTable(
  'security_case_relationships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceCaseId: uuid('source_case_id')
      .notNull()
      .references(() => securityCases.id, { onDelete: 'cascade' }),
    relatedCaseId: uuid('related_case_id')
      .notNull()
      .references(() => securityCases.id, { onDelete: 'cascade' }),
    type: securityCaseRelationshipType('type').notNull(),
    status: securityCaseRelationshipStatus('status').notNull().default('suggested'),
    /** Why the link exists. Required: a bare link is not an explanation. */
    rationale: text('rationale').notNull(),
    /**
     * Bounded list of the records the link rests on, e.g.
     * `[{ "kind": "finding", "id": "..." }]`. References only — no copied
     * evidence, so a relationship never becomes a second, unaudited copy of
     * another case's material.
     */
    evidence: jsonb('evidence')
      .$type<{ kind: 'finding' | 'alert' | 'case' | 'event'; id: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** 'correlation' when a rule produced it, 'operator' when a person did. */
    origin: text('origin').notNull().default('operator'),
    suggestedByUserId: uuid('suggested_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    confirmedByUserId: uuid('confirmed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    withdrawnByUserId: uuid('withdrawn_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    withdrawalReason: text('withdrawal_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_case_relationships_pair_key').on(
      sql`least(${t.sourceCaseId}, ${t.relatedCaseId})`,
      sql`greatest(${t.sourceCaseId}, ${t.relatedCaseId})`,
      t.type,
    ),
    index('security_case_relationships_source_idx').on(t.sourceCaseId, t.status),
    index('security_case_relationships_related_idx').on(t.relatedCaseId, t.status),
    index('security_case_relationships_status_idx').on(t.status, t.createdAt),
    check('security_case_relationships_no_self_link', sql`${t.sourceCaseId} <> ${t.relatedCaseId}`),
    check(
      'security_case_relationships_canonical_order',
      sql`${t.sourceCaseId} < ${t.relatedCaseId}`,
    ),
    check(
      'security_case_relationships_rationale_length',
      sql`length(${t.rationale}) between 10 and 2000`,
    ),
    check(
      'security_case_relationships_withdrawal_reason_length',
      sql`${t.withdrawalReason} is null or length(${t.withdrawalReason}) between 10 and 2000`,
    ),
    // A confirmed link carries the moment it was confirmed; a suggestion carries
    // neither a time nor a confirmer. The confirming account is not required:
    // `confirmed_by_user_id` is `on delete set null`, so erasing a person must not
    // invalidate the record of the decision they took.
    check(
      'security_case_relationships_confirmed_consistency',
      sql`(${t.status} = 'confirmed' and ${t.confirmedAt} is not null)
        or (${t.status} = 'suggested'
            and ${t.confirmedAt} is null and ${t.confirmedByUserId} is null)
        or ${t.status} = 'withdrawn'`,
    ),
    check(
      'security_case_relationships_withdrawn_consistency',
      sql`(${t.status} = 'withdrawn'
            and ${t.withdrawnAt} is not null and ${t.withdrawnByUserId} is not null
            and ${t.withdrawalReason} is not null)
        or (${t.status} <> 'withdrawn'
            and ${t.withdrawnAt} is null and ${t.withdrawalReason} is null)`,
    ),
    check(
      'security_case_relationships_origin_format',
      sql`${t.origin} in ('correlation', 'operator')`,
    ),
  ],
);

/**
 * One SLA clock per case, covering the current investigation.
 *
 * The due timestamps are computed once, at clock start, from the versioned
 * policy, and stored. Nothing recalculates them later: a policy change applies
 * to new clocks, and a case that is reopened starts a fresh clock whose previous
 * outcome survives in `security_case_sla_events`.
 *
 * Pausing never rewrites a due date. It accumulates `pausedSeconds`, and the
 * effective deadline is the stored due time plus that total, so the pause
 * history and the deadline cannot disagree.
 */
export const securityCaseSlaClocks = pgTable(
  'security_case_sla_clocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => securityCases.id, { onDelete: 'cascade' }),
    /** The priority the targets were computed from, fixed at start. */
    priority: securitySlaPriority('priority').notNull(),
    policyVersion: smallint('policy_version').notNull(),
    policyKey: text('policy_key').notNull(),
    /** The persisted event the clock counts from: the case's `opened_at`. */
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    acknowledgeDueAt: timestamp('acknowledge_due_at', { withTimezone: true }).notNull(),
    assignDueAt: timestamp('assign_due_at', { withTimezone: true }).notNull(),
    firstUpdateDueAt: timestamp('first_update_due_at', { withTimezone: true }).notNull(),
    reviewDueAt: timestamp('review_due_at', { withTimezone: true }).notNull(),
    escalateDueAt: timestamp('escalate_due_at', { withTimezone: true }).notNull(),
    resolveDueAt: timestamp('resolve_due_at', { withTimezone: true }).notNull(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    /** Mirrors `security_cases.assigned_at`, kept here so the clock is one read. */
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    firstUpdateAt: timestamp('first_update_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    state: securitySlaState('state').notNull().default('running'),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    pausedByUserId: uuid('paused_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    pauseReason: text('pause_reason'),
    /** Total paused time, added to every due time when a deadline is judged. */
    pausedSeconds: integer('paused_seconds').notNull().default(0),
    breachedAt: timestamp('breached_at', { withTimezone: true }),
    /** The first target to breach, kept for the queue and the dashboard. */
    breachedTarget: securitySlaTarget('breached_target'),
    /** Set when the clock is restarted after a reopen. */
    cycle: smallint('cycle').notNull().default(1),
    lastEvaluatedAt: timestamp('last_evaluated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_case_sla_clocks_case_key').on(t.caseId),
    index('security_case_sla_clocks_state_idx').on(t.state, t.resolveDueAt),
    check('security_case_sla_clocks_cycle_bounds', sql`${t.cycle} between 1 and 20`),
    check('security_case_sla_clocks_paused_seconds', sql`${t.pausedSeconds} >= 0`),
    check('security_case_sla_clocks_policy_version', sql`${t.policyVersion} >= 1`),
    check(
      'security_case_sla_clocks_pause_consistency',
      sql`(${t.state} = 'paused'
            and ${t.pausedAt} is not null and ${t.pausedByUserId} is not null
            and ${t.pauseReason} is not null)
        or (${t.state} <> 'paused' and ${t.pausedAt} is null)`,
    ),
    check(
      'security_case_sla_clocks_pause_reason_length',
      sql`${t.pauseReason} is null or length(${t.pauseReason}) between 10 and 500`,
    ),
    check(
      'security_case_sla_clocks_breach_consistency',
      sql`(${t.state} = 'breached' and ${t.breachedAt} is not null and ${t.breachedTarget} is not null)
        or (${t.state} <> 'breached' and ${t.breachedAt} is null and ${t.breachedTarget} is null)`,
    ),
  ],
);

/** Append-only history of a clock: started, paused, resumed, breached, met. */
export const securityCaseSlaEvents = pgTable(
  'security_case_sla_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clockId: uuid('clock_id')
      .notNull()
      .references(() => securityCaseSlaClocks.id, { onDelete: 'cascade' }),
    kind: securitySlaEventKind('kind').notNull(),
    target: securitySlaTarget('target'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('security_case_sla_events_clock_idx').on(t.clockId, t.createdAt),
    check(
      'security_case_sla_events_reason_length',
      sql`${t.reason} is null or length(${t.reason}) between 5 and 500`,
    ),
  ],
);

/**
 * One escalation raised by the SLA watcher: a deadline is close, or it has
 * passed. The unique key on (clock, kind, target) is what makes the watcher
 * idempotent — a second pass inserts nothing, so a breach cannot page twice.
 *
 * `delivery` records honestly what happened to the notification: which staff
 * were reached in-app, and that no outbound channel was used. Outbound delivery
 * belongs to alert records, and an SLA escalation is not an alert.
 */
export const securityCaseEscalations = pgTable(
  'security_case_escalations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => securityCases.id, { onDelete: 'cascade' }),
    clockId: uuid('clock_id')
      .notNull()
      .references(() => securityCaseSlaClocks.id, { onDelete: 'cascade' }),
    kind: securityCaseEscalationKind('kind').notNull(),
    target: securitySlaTarget('target').notNull(),
    state: securityCaseEscalationState('state').notNull().default('open'),
    /** The deadline this escalation is about, as judged at raise time. */
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    /** How late, in seconds. Zero for an approaching-deadline warning. */
    latenessSeconds: integer('lateness_seconds').notNull().default(0),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
    notifiedUserIds: jsonb('notified_user_ids')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /**
     * Bounded notification attempts. In-app delivery is a single insert, so a
     * failure means the write did not happen; the next pass tries again, and
     * after three failures the escalation is recorded as undelivered rather
     * than retried forever.
     */
    attempts: smallint('attempts').notNull().default(0),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    deliveryNote: text('delivery_note').notNull(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedByUserId: uuid('acknowledged_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    resolutionNote: text('resolution_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_case_escalations_window_key').on(t.clockId, t.kind, t.target),
    index('security_case_escalations_case_idx').on(t.caseId, t.raisedAt),
    index('security_case_escalations_open_idx').on(t.state, t.raisedAt),
    check('security_case_escalations_lateness', sql`${t.latenessSeconds} >= 0`),
    check('security_case_escalations_attempt_bounds', sql`${t.attempts} between 0 and 3`),
    check(
      'security_case_escalations_resolution_consistency',
      sql`(${t.state} = 'resolved'
            and ${t.resolvedAt} is not null and ${t.resolvedByUserId} is not null
            and ${t.resolutionNote} is not null)
        or (${t.state} <> 'resolved'
            and ${t.resolvedAt} is null and ${t.resolutionNote} is null)`,
    ),
    check(
      'security_case_escalations_acknowledgement_consistency',
      sql`(${t.acknowledgedAt} is null and ${t.acknowledgedByUserId} is null)
        or (${t.acknowledgedAt} is not null and ${t.acknowledgedByUserId} is not null)`,
    ),
    check(
      'security_case_escalations_resolution_note_length',
      sql`${t.resolutionNote} is null or length(${t.resolutionNote}) between 10 and 1000`,
    ),
    check(
      'security_case_escalations_delivery_note_length',
      sql`length(${t.deliveryNote}) between 5 and 500`,
    ),
  ],
);

export type SecurityCaseRelationshipRow = typeof securityCaseRelationships.$inferSelect;
export type SecurityCaseSlaClockRow = typeof securityCaseSlaClocks.$inferSelect;
export type SecurityCaseSlaEventRow = typeof securityCaseSlaEvents.$inferSelect;
export type SecurityCaseEscalationRow = typeof securityCaseEscalations.$inferSelect;
