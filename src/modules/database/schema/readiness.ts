import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  actionPriority,
  actionSource,
  actionStatus,
  profileOwnerType,
  readinessClaimDecision,
  readinessClaimStatus,
  readinessOutcome,
  readinessRequirementStatus,
  readinessTemplateStatus,
} from "./enums";
import { opportunities } from "./opportunities";
import { organisations } from "./organisations";
import { eligibilityProfiles } from "./profiles";
import { users } from "./users";

/**
 * Readiness templates.
 *
 * A template is a versioned checklist for one kind of applicant. Published
 * versions are immutable: a change to a checklist is a new row with a higher
 * `version`, so an old readiness assessment keeps pointing at the exact
 * requirements it was judged against.
 */
export const readinessTemplates = pgTable(
  "readiness_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 60 }).notNull(),
    version: integer("version").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description").notNull(),
    /** Empty means the template applies to every applicant type it names by owner type. */
    applicantTypes: text("applicant_types")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ownerType: profileOwnerType("owner_type"),
    status: readinessTemplateStatus("status").notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("readiness_templates_slug_version_unique_idx").on(
      table.slug,
      table.version,
    ),
    index("readiness_templates_status_idx").on(table.status, table.slug),
    check("readiness_templates_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    check("readiness_templates_version_positive", sql`${table.version} > 0`),
    check(
      "readiness_templates_published_has_timestamp",
      sql`(${table.status} = 'published') = (${table.publishedAt} is not null)`,
    ),
  ],
);

export const readinessTemplateRequirements = pgTable(
  "readiness_template_requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => readinessTemplates.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    code: varchar("code", { length: 60 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description").notNull(),
    mandatory: boolean("mandatory").notNull().default(true),
    /** The profile column that satisfies this requirement, when one does. */
    profileField: varchar("profile_field", { length: 40 }),
    /** Only applicants of these types are judged against this requirement. */
    applicantTypes: text("applicant_types")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** A claimed document must be looked at by a person before it counts. */
    verificationRequired: boolean("verification_required").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    uniqueIndex("readiness_template_requirements_code_unique_idx").on(
      table.templateId,
      table.code,
    ),
    index("readiness_template_requirements_template_idx").on(
      table.templateId,
      table.sortOrder,
    ),
    check(
      "readiness_template_requirements_code_format",
      sql`${table.code} ~ '^[a-z][a-z0-9_.-]*$'`,
    ),
  ],
);

/**
 * An applicant's own statement that a requirement is prepared. This is never a
 * verification: `verificationRequired` requirements become `needs_review`, and
 * nothing in this table can mark a document officially valid.
 */
export const readinessRequirementClaims = pgTable(
  "readiness_requirement_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => eligibilityProfiles.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requirementCode: varchar("requirement_code", { length: 60 }).notNull(),
    status: readinessClaimStatus("status").notNull(),
    note: text("note"),
    /** Set only by an independent reviewer, never by the applicant. */
    decision: readinessClaimDecision("decision"),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("readiness_requirement_claims_profile_code_unique_idx").on(
      table.profileId,
      table.requirementCode,
    ),
    index("readiness_requirement_claims_decision_idx").on(
      table.decision,
      table.decidedAt,
    ),
    check(
      "readiness_requirement_claims_note_not_blank",
      sql`${table.note} is null or length(btrim(${table.note})) > 0`,
    ),
    check(
      "readiness_requirement_claims_decision_complete",
      sql`(${table.decision} is null) = (${table.decidedAt} is null) and (${table.decision} is null) = (${table.decidedByUserId} is null)`,
    ),
    check(
      "readiness_requirement_claims_decision_note",
      sql`${table.decisionNote} is null or length(btrim(${table.decisionNote})) > 0`,
    ),
  ],
);

/** Immutable readiness assessment. Re-running identical inputs reuses the row. */
export const readinessAssessments = pgTable(
  "readiness_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => readinessTemplates.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    templateSlug: varchar("template_slug", { length: 60 }).notNull(),
    templateVersion: integer("template_version").notNull(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => eligibilityProfiles.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    profileVersion: integer("profile_version").notNull(),
    ownerType: profileOwnerType("owner_type").notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    organisationId: uuid("organisation_id").references(() => organisations.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    opportunityId: uuid("opportunity_id").references(() => opportunities.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    outcome: readinessOutcome("outcome").notNull(),
    engineVersion: varchar("engine_version", { length: 20 }).notNull(),
    inputHash: char("input_hash", { length: 64 }).notNull(),
    requirementsTotal: integer("requirements_total").notNull(),
    requirementsSatisfied: integer("requirements_satisfied").notNull(),
    requirementsMissing: integer("requirements_missing").notNull(),
    requirementsNeedingReview: integer("requirements_needing_review").notNull(),
    requirementsNotApplicable: integer("requirements_not_applicable").notNull(),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("readiness_assessments_input_unique_idx").on(
      table.templateId,
      table.profileId,
      table.profileVersion,
      table.engineVersion,
      table.inputHash,
    ),
    index("readiness_assessments_profile_idx").on(table.profileId, table.evaluatedAt),
    index("readiness_assessments_opportunity_idx").on(table.opportunityId),
    check(
      "readiness_assessments_hash_format",
      sql`${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "readiness_assessments_owner_identity",
      sql`(${table.ownerType} = 'individual' and ${table.organisationId} is null)
        or (${table.ownerType} = 'organisation' and ${table.organisationId} is not null)`,
    ),
  ],
);

export const readinessAssessmentRequirements = pgTable(
  "readiness_assessment_requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => readinessAssessments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requirementCode: varchar("requirement_code", { length: 60 }).notNull(),
    requirementName: varchar("requirement_name", { length: 160 }).notNull(),
    mandatory: boolean("mandatory").notNull(),
    status: readinessRequirementStatus("status").notNull(),
    explanation: text("explanation").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("readiness_assessment_requirements_assessment_idx").on(
      table.assessmentId,
      table.sortOrder,
    ),
    check(
      "readiness_assessment_requirements_explanation_not_blank",
      sql`length(btrim(${table.explanation})) > 0`,
    ),
  ],
);

/**
 * Deterministic action plan items. `reference` names the criterion or
 * requirement that produced the action, so an action is never invented and its
 * origin can be shown.
 */
export const applicantActions = pgTable(
  "applicant_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    organisationId: uuid("organisation_id").references(() => organisations.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    profileId: uuid("profile_id").references(() => eligibilityProfiles.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    opportunityId: uuid("opportunity_id").references(() => opportunities.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    source: actionSource("source").notNull(),
    reference: varchar("reference", { length: 120 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description").notNull(),
    reason: text("reason").notNull(),
    priority: actionPriority("priority").notNull().default("medium"),
    status: actionStatus("status").notNull().default("open"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("applicant_actions_origin_unique_idx")
      .on(table.profileId, table.opportunityId, table.source, table.reference)
      .where(sql`${table.opportunityId} is not null and ${table.profileId} is not null`),
    index("applicant_actions_user_status_idx").on(table.userId, table.status),
    index("applicant_actions_organisation_idx").on(table.organisationId, table.status),
    check(
      "applicant_actions_completion_matches_status",
      sql`(${table.status} = 'done') = (${table.completedAt} is not null)`,
    ),
    check(
      "applicant_actions_title_not_blank",
      sql`length(btrim(${table.title})) > 0 and length(btrim(${table.reason})) > 0`,
    ),
  ],
);

export type ReadinessTemplate = typeof readinessTemplates.$inferSelect;
export type ReadinessTemplateRequirement =
  typeof readinessTemplateRequirements.$inferSelect;
export type ReadinessAssessment = typeof readinessAssessments.$inferSelect;
export type ReadinessAssessmentRequirement =
  typeof readinessAssessmentRequirements.$inferSelect;
export type ApplicantAction = typeof applicantActions.$inferSelect;
