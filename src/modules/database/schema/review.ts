import { sql } from "drizzle-orm";
import {
  char,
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
  varchar,
} from "drizzle-orm/pg-core";

import { discoveryCandidateChanges, discoveryCandidateMatches } from "./discovery";
import {
  actorType,
  changeImpact,
  checklistItemStatus,
  claimConflictResolution,
  claimConflictStatus,
  duplicateDecision,
  evidenceClaim,
  evidenceDecisionKind,
  reviewDecision,
  reviewSubjectType,
  reviewTaskStatus,
  reviewTaskType,
  reviewerPermission,
  reviewerStatus,
  verificationItem,
  verificationOutcome,
} from "./enums";
import { opportunities } from "./opportunities";
import { opportunityEvidence } from "./opportunity-evidence";
import { users } from "./users";

/**
 * Human review.
 *
 * Reviewer authority is a platform grant, not an organisation role. It is
 * created by an operator (a CLI or another server-side process), carries an
 * explicit permission set, and is never derived from a request body. Every
 * consequential decision is written to an append-only table so a later change
 * cannot rewrite what a reviewer decided.
 */

export const reviewers = pgTable(
  "reviewers",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    status: reviewerStatus("status").notNull().default("active"),
    grantedByUserId: uuid("granted_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    grantReason: text("grant_reason").notNull(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspensionReason: text("suspension_reason"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    revokedReason: text("revoked_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("reviewers_status_idx").on(table.status),
    check(
      "reviewers_grant_reason_not_blank",
      sql`length(btrim(${table.grantReason})) > 0`,
    ),
    check(
      "reviewers_active_has_no_stop",
      sql`${table.status} <> 'active' or (${table.suspendedAt} is null and ${table.revokedAt} is null)`,
    ),
    check(
      "reviewers_suspended_has_timestamp",
      sql`${table.status} <> 'suspended' or (${table.suspendedAt} is not null and ${table.revokedAt} is null)`,
    ),
    check(
      "reviewers_revoked_has_actor",
      sql`${table.status} <> 'revoked' or (${table.revokedAt} is not null and ${table.revokedByUserId} is not null and ${table.revokedReason} is not null)`,
    ),
  ],
);

export const reviewerPermissions = pgTable(
  "reviewer_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => reviewers.userId, { onDelete: "cascade", onUpdate: "cascade" }),
    permission: reviewerPermission("permission").notNull(),
    grantedByUserId: uuid("granted_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    revokeReason: text("revoke_reason"),
  },
  (table) => [
    uniqueIndex("reviewer_permissions_active_unique_idx")
      .on(table.reviewerUserId, table.permission)
      .where(sql`${table.revokedAt} is null`),
    index("reviewer_permissions_reviewer_idx").on(table.reviewerUserId),
    check(
      "reviewer_permissions_revocation_complete",
      sql`${table.revokedAt} is null or (${table.revokedByUserId} is not null and ${table.revokeReason} is not null)`,
    ),
  ],
);

/** Append-only log of grants, suspensions, revocations and permission changes. */
export const reviewerEvents = pgTable(
  "reviewer_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    eventType: varchar("event_type", { length: 40 }).notNull(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    permission: reviewerPermission("permission"),
    reason: text("reason").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("reviewer_events_reviewer_idx").on(table.reviewerUserId, table.createdAt),
    check(
      "reviewer_events_type_valid",
      sql`${table.eventType} in ('granted','suspended','reactivated','revoked','permission_granted','permission_revoked')`,
    ),
    check("reviewer_events_reason_not_blank", sql`length(btrim(${table.reason})) > 0`),
    check(
      "reviewer_events_metadata_is_object",
      sql`jsonb_typeof(${table.metadata}) = 'object'`,
    ),
  ],
);

export const reviewAssignments = pgTable(
  "review_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectType: reviewSubjectType("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    assignedByUserId: uuid("assigned_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releasedByUserId: uuid("released_by_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    releaseReason: text("release_reason"),
  },
  (table) => [
    uniqueIndex("review_assignments_active_unique_idx")
      .on(table.subjectType, table.subjectId)
      .where(sql`${table.releasedAt} is null`),
    index("review_assignments_reviewer_idx").on(table.reviewerUserId, table.releasedAt),
    check(
      "review_assignments_release_complete",
      sql`${table.releasedAt} is null or (${table.releasedByUserId} is not null and ${table.releaseReason} is not null)`,
    ),
  ],
);

/** Append-only record of a review outcome on a candidate or an opportunity. */
export const reviewDecisions = pgTable(
  "review_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectType: reviewSubjectType("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    decision: reviewDecision("decision").notNull(),
    reason: text("reason").notNull(),
    notes: text("notes"),
    previousState: varchar("previous_state", { length: 30 }),
    newState: varchar("new_state", { length: 30 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("review_decisions_subject_idx").on(
      table.subjectType,
      table.subjectId,
      table.createdAt,
    ),
    check("review_decisions_reason_not_blank", sql`length(btrim(${table.reason})) > 0`),
  ],
);

/** Append-only record of a decision on one evidence claim. */
export const evidenceDecisions = pgTable(
  "evidence_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    evidenceId: uuid("evidence_id")
      .notNull()
      .references(() => opportunityEvidence.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    decision: evidenceDecisionKind("decision").notNull(),
    reason: text("reason").notNull(),
    notes: text("notes"),
    /** Hash of the claim text at decision time, so a later edit is detectable. */
    evidenceVersion: char("evidence_version", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("evidence_decisions_evidence_idx").on(table.evidenceId, table.createdAt),
    check("evidence_decisions_reason_not_blank", sql`length(btrim(${table.reason})) > 0`),
    check(
      "evidence_decisions_version_format",
      sql`${table.evidenceVersion} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const claimConflicts = pgTable(
  "claim_conflicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    claim: evidenceClaim("claim").notNull(),
    evidenceAId: uuid("evidence_a_id")
      .notNull()
      .references(() => opportunityEvidence.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    evidenceBId: uuid("evidence_b_id")
      .notNull()
      .references(() => opportunityEvidence.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    status: claimConflictStatus("status").notNull().default("open"),
    resolution: claimConflictResolution("resolution"),
    resolutionNote: text("resolution_note"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("claim_conflicts_pair_unique_idx").on(
      table.evidenceAId,
      table.evidenceBId,
    ),
    index("claim_conflicts_opportunity_idx").on(table.opportunityId, table.status),
    check(
      "claim_conflicts_distinct_evidence",
      sql`${table.evidenceAId} <> ${table.evidenceBId}`,
    ),
    check(
      "claim_conflicts_resolution_complete",
      sql`(${table.status} = 'open') = (${table.resolvedAt} is null)`,
    ),
    check(
      "claim_conflicts_resolution_present",
      sql`${table.status} = 'open' or (${table.resolution} is not null and ${table.resolvedByUserId} is not null)`,
    ),
  ],
);

/** Append-only verification attempt with its checklist. */
export const opportunityVerifications = pgTable(
  "opportunity_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    outcome: verificationOutcome("outcome").notNull(),
    checklist: jsonb("checklist").$type<Record<string, unknown>>().notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("opportunity_verifications_opportunity_idx").on(
      table.opportunityId,
      table.createdAt,
    ),
    check(
      "opportunity_verifications_reason_not_blank",
      sql`length(btrim(${table.reason})) > 0`,
    ),
    check(
      "opportunity_verifications_checklist_is_object",
      sql`jsonb_typeof(${table.checklist}) = 'object'`,
    ),
    check(
      "opportunity_verifications_item_valid",
      sql`${table.checklist} -> 'items' is not null and jsonb_typeof(${table.checklist} -> 'items') = 'array'`,
    ),
  ],
);

/** Append-only record of how one duplicate match was resolved. */
export const duplicateResolutions = pgTable(
  "duplicate_resolutions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    matchId: uuid("match_id")
      .notNull()
      .unique()
      .references(() => discoveryCandidateMatches.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
    decision: duplicateDecision("decision").notNull(),
    canonicalOpportunityId: uuid("canonical_opportunity_id").references(
      () => opportunities.id,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    reason: text("reason").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "duplicate_resolutions_canonical_required",
      sql`${table.decision} <> 'confirmed_duplicate' or ${table.canonicalOpportunityId} is not null`,
    ),
    check(
      "duplicate_resolutions_reason_not_blank",
      sql`length(btrim(${table.reason})) > 0`,
    ),
  ],
);

/**
 * A unit of review work. Tasks are the queue's durable backlog: they survive a
 * restart, carry their own priority and version, and are closed by a reviewer
 * with a reason rather than deleted.
 */
export const reviewTasks = pgTable(
  "review_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskType: reviewTaskType("task_type").notNull(),
    subjectType: reviewSubjectType("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    status: reviewTaskStatus("status").notNull().default("open"),
    priority: smallint("priority").notNull().default(2),
    reason: text("reason").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdByType: actorType("created_by_type").notNull().default("system"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    resolutionNote: text("resolution_note"),
    version: integer("version").notNull().default(0),
  },
  (table) => [
    uniqueIndex("review_tasks_open_unique_idx")
      .on(table.taskType, table.subjectType, table.subjectId)
      .where(sql`${table.status} in ('open', 'in_progress')`),
    index("review_tasks_status_idx").on(table.status, table.priority, table.createdAt),
    index("review_tasks_subject_idx").on(table.subjectType, table.subjectId),
    check("review_tasks_priority_range", sql`${table.priority} between 1 and 3`),
    check("review_tasks_reason_not_blank", sql`length(btrim(${table.reason})) > 0`),
    check(
      "review_tasks_resolution_complete",
      sql`(${table.status} in ('resolved', 'dismissed')) = (${table.resolvedAt} is not null and ${table.resolvedByUserId} is not null)`,
    ),
    check(
      "review_tasks_metadata_is_object",
      sql`jsonb_typeof(${table.metadata}) = 'object'`,
    ),
  ],
);

/**
 * Classification of one discovery change. Kept beside the append-only change
 * log rather than on it, so the observation itself is never rewritten.
 */
export const discoveryChangeAssessments = pgTable(
  "discovery_change_assessments",
  {
    changeId: uuid("change_id")
      .primaryKey()
      .references(() => discoveryCandidateChanges.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    impact: changeImpact("impact").notNull(),
    reason: text("reason").notNull(),
    assessedAt: timestamp("assessed_at", { withTimezone: true }).notNull().defaultNow(),
    reviewTaskId: uuid("review_task_id").references(() => reviewTasks.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("discovery_change_assessments_impact_idx").on(table.impact, table.assessedAt),
    check(
      "discovery_change_assessments_reason_not_blank",
      sql`length(btrim(${table.reason})) > 0`,
    ),
  ],
);

export type Reviewer = typeof reviewers.$inferSelect;
export type ReviewerPermissionRow = typeof reviewerPermissions.$inferSelect;
export type ReviewerEvent = typeof reviewerEvents.$inferSelect;
export type ReviewAssignment = typeof reviewAssignments.$inferSelect;
export type ReviewDecisionRow = typeof reviewDecisions.$inferSelect;
export type EvidenceDecisionRow = typeof evidenceDecisions.$inferSelect;
export type ClaimConflict = typeof claimConflicts.$inferSelect;
export type OpportunityVerification = typeof opportunityVerifications.$inferSelect;
export type DuplicateResolution = typeof duplicateResolutions.$inferSelect;
export type ReviewTask = typeof reviewTasks.$inferSelect;
export type DiscoveryChangeAssessment = typeof discoveryChangeAssessments.$inferSelect;
export type VerificationItemName = (typeof verificationItem.enumValues)[number];
export type ChecklistStatus = (typeof checklistItemStatus.enumValues)[number];
