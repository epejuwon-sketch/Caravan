import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import { integrationClients, integrationTokens } from './integration';
import { securityAlerts, securityCases, riskFindings } from './security';
import { sessions } from './auth';
import {
  securityRecoveryTaskStatus,
  securityResponseAction,
  securityResponseActivityKind,
  securityResponseDecision,
  securityResponseRecoveryState,
  securityResponseStatus,
  securityResponseTargetType,
} from './enums';

/**
 * Controlled security response (OLAJI milestone 6).
 *
 * A proposal is the only way an OLAJI finding becomes an action on a real
 * record. It names one allowlisted action, one identified target, the state
 * that target was observed in, and the finding that justifies it. Submission
 * freezes those fields behind a payload hash; approval is bound to that hash;
 * execution re-reads the target and refuses if anything moved.
 *
 * Deliberately absent: account suspension, organisation deletion, billing or
 * payment changes, and anything that touches funding records. Those are not
 * "not yet implemented" — they are outside what a security response may do.
 */
export const securityResponseProposals = pgTable(
  'security_response_proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Human reference, e.g. RESP-000123. */
    reference: text('reference').notNull(),
    action: securityResponseAction('action').notNull(),
    targetType: securityResponseTargetType('target_type').notNull(),
    /** The exact row the action addresses. Never a pattern or a filter. */
    targetId: uuid('target_id').notNull(),
    /**
     * A readable, non-secret snapshot of the target at submission, so the
     * screen still explains what was approved after the target is deleted.
     */
    targetLabel: text('target_label').notNull(),
    /** Whose access the target belongs to. Drives the owner-account guard. */
    subjectUserId: uuid('subject_user_id').references(() => users.id, { onDelete: 'set null' }),
    subjectOrganisationId: uuid('subject_organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    /** The finding that justifies this. A response never exists on its own. */
    findingId: uuid('finding_id')
      .notNull()
      .references(() => riskFindings.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').references(() => securityCases.id, { onDelete: 'set null' }),
    alertId: uuid('alert_id').references(() => securityAlerts.id, { onDelete: 'set null' }),
    /** Why this action, in the requester's words. Required before submission. */
    reason: text('reason').notNull(),
    /** References to supporting records, e.g. `finding:…`, `alert:…`. */
    evidenceRefs: text('evidence_refs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /**
     * The target state observed at submission. Execution compares against the
     * live row and fails closed when it differs, so an action approved against
     * a stale reading never lands on a changed record.
     */
    expectedState: jsonb('expected_state').notNull(),
    /** SHA-256 over action, target, expected state and subject. */
    payloadHash: text('payload_hash').notNull(),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Independent approvals this action needs, from the catalogue at submission. */
    requiredApprovals: smallint('required_approvals').notNull(),
    status: securityResponseStatus('status').notNull().default('draft'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** Approval deadline. An approval older than this cannot be executed. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    /** Execution attempts, bounded so a broken target cannot be retried forever. */
    executionAttempts: smallint('execution_attempts').notNull().default(0),
    executionClaimedAt: timestamp('execution_claimed_at', { withTimezone: true }),
    executionStartedAt: timestamp('execution_started_at', { withTimezone: true }),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    executedByUserId: uuid('executed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** What the underlying service actually reported. Never optimistic. */
    executionResult: jsonb('execution_result'),
    failureReason: text('failure_reason'),
    /** Requested containment length, clamped against the catalogue at execution. */
    containmentMinutes: smallint('containment_minutes'),
    /** Set only for actions the catalogue marks reversible. */
    containmentStartedAt: timestamp('containment_started_at', { withTimezone: true }),
    containmentUntil: timestamp('containment_until', { withTimezone: true }),
    recoveryState: securityResponseRecoveryState('recovery_state')
      .notNull()
      .default('not_required'),
    restoredAt: timestamp('restored_at', { withTimezone: true }),
    restorationResult: jsonb('restoration_result'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_response_proposals_reference_key').on(t.reference),
    index('security_response_proposals_status_idx').on(t.status, t.createdAt),
    index('security_response_proposals_target_idx').on(t.targetType, t.targetId),
    index('security_response_proposals_finding_idx').on(t.findingId),
    index('security_response_proposals_case_idx').on(t.caseId),
    // The maintenance sweep looks for approved proposals whose window closed.
    index('security_response_proposals_expiry_idx').on(t.status, t.expiresAt),
    index('security_response_proposals_containment_idx').on(t.recoveryState, t.containmentUntil),
    check('security_response_proposals_reference_format', sql`${t.reference} ~ '^RESP-[0-9]{6,}$'`),
    check('security_response_proposals_hash_format', sql`${t.payloadHash} ~ '^[a-f0-9]{64}$'`),
    check(
      'security_response_proposals_reason_length',
      sql`length(${t.reason}) between 20 and 2000`,
    ),
    check(
      'security_response_proposals_label_length',
      sql`length(${t.targetLabel}) between 1 and 200`,
    ),
    check('security_response_proposals_evidence_bounds', sql`cardinality(${t.evidenceRefs}) <= 20`),
    check(
      'security_response_proposals_approval_bounds',
      sql`${t.requiredApprovals} between 1 and 2`,
    ),
    check(
      'security_response_proposals_attempt_bounds',
      sql`${t.executionAttempts} between 0 and 5`,
    ),
    // A submitted proposal must carry a deadline; a draft must not.
    check(
      'security_response_proposals_submission_consistency',
      sql`(${t.status} = 'draft' and ${t.submittedAt} is null and ${t.expiresAt} is null)
        or (${t.status} <> 'draft' and ${t.submittedAt} is not null and ${t.expiresAt} is not null)`,
    ),
    check(
      'security_response_proposals_expiry_order',
      sql`${t.expiresAt} is null or ${t.expiresAt} > ${t.submittedAt}`,
    ),
    // A containment window only exists on a reversible action, and it must be
    // bounded: there is no open-ended restriction.
    check(
      'security_response_proposals_containment_minutes',
      sql`${t.containmentMinutes} is null or ${t.containmentMinutes} between 5 and 1440`,
    ),
    check(
      'security_response_proposals_containment_order',
      sql`${t.containmentUntil} is null
        or (${t.containmentStartedAt} is not null and ${t.containmentUntil} > ${t.containmentStartedAt})`,
    ),
    check(
      'security_response_proposals_execution_consistency',
      sql`(${t.status} in ('completed', 'reversed') and ${t.executedAt} is not null)
        or (${t.status} <> 'completed' and ${t.status} <> 'reversed' and ${t.executedAt} is null)`,
    ),
    check(
      'security_response_proposals_failure_consistency',
      sql`(${t.status} = 'failed' and ${t.failureReason} is not null)
        or (${t.status} <> 'failed' and ${t.failureReason} is null)`,
    ),
    check(
      'security_response_proposals_rejection_consistency',
      sql`(${t.status} = 'rejected' and ${t.rejectionReason} is not null)
        or (${t.status} <> 'rejected' and ${t.rejectionReason} is null)`,
    ),
  ],
);

/**
 * One row per approver decision. The payload hash recorded here is the hash the
 * approver saw; if the proposal's hash ever differs, the approval is void.
 * A unique index on (proposal, approver) makes "approve twice" impossible.
 */
export const securityResponseApprovals = pgTable(
  'security_response_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => securityResponseProposals.id, { onDelete: 'cascade' }),
    approverUserId: uuid('approver_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    decision: securityResponseDecision('decision').notNull(),
    reason: text('reason').notNull(),
    /** The proposal hash this decision was made against. */
    payloadHash: text('payload_hash').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_response_approvals_proposal_approver_key').on(
      t.proposalId,
      t.approverUserId,
    ),
    index('security_response_approvals_proposal_idx').on(t.proposalId, t.decidedAt),
    check('security_response_approvals_hash_format', sql`${t.payloadHash} ~ '^[a-f0-9]{64}$'`),
    check(
      'security_response_approvals_reason_length',
      sql`length(${t.reason}) between 10 and 2000`,
    ),
  ],
);

/** The proposal's own timeline, so a reviewer reads one ordered story. */
export const securityResponseActivity = pgTable(
  'security_response_activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => securityResponseProposals.id, { onDelete: 'cascade' }),
    kind: securityResponseActivityKind('kind').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Null for system entries (maintenance expiry, containment expiry). */
    note: text('note'),
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('security_response_activity_proposal_idx').on(t.proposalId, t.createdAt),
    check('security_response_activity_note_length', sql`length(${t.note}) <= 2000`),
  ],
);

/**
 * A human recovery task. Created instead of a blind restore when the target
 * changed after containment began: OLAJI must never undo somebody else's
 * administrative decision while claiming it restored its own.
 */
export const securityRecoveryTasks = pgTable(
  'security_recovery_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => securityResponseProposals.id, { onDelete: 'cascade' }),
    targetType: securityResponseTargetType('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    /** Why a person must act, in plain words. */
    reason: text('reason').notNull(),
    status: securityRecoveryTaskStatus('status').notNull().default('open'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNote: text('resolution_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('security_recovery_tasks_proposal_key').on(t.proposalId),
    index('security_recovery_tasks_status_idx').on(t.status, t.createdAt),
    check('security_recovery_tasks_reason_length', sql`length(${t.reason}) between 20 and 2000`),
    check(
      'security_recovery_tasks_resolution_consistency',
      sql`(${t.status} = 'open' and ${t.resolvedAt} is null)
        or (${t.status} <> 'open' and ${t.resolvedAt} is not null)`,
    ),
  ],
);

/**
 * Documented for completeness: a proposal may only address a row that exists in
 * one of these tables. The union is expressed in code (`catalogue.ts`) because a
 * foreign key cannot point at four tables; the enum above pins the table.
 */
export const SECURITY_RESPONSE_TARGET_TABLES = {
  session: sessions,
  user_sessions: users,
  integration_token: integrationTokens,
  integration_principal: integrationClients,
} as const;

export type SecurityResponseProposalRow = typeof securityResponseProposals.$inferSelect;
export type SecurityResponseApprovalRow = typeof securityResponseApprovals.$inferSelect;
export type SecurityResponseActivityRow = typeof securityResponseActivity.$inferSelect;
export type SecurityRecoveryTaskRow = typeof securityRecoveryTasks.$inferSelect;
