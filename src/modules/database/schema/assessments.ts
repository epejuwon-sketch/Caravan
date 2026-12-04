import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  eligibilityCriterionResult,
  eligibilityCriterionType,
  eligibilityOutcome,
  eligibilityRequirement,
  opportunityStatus,
  profileOwnerType,
} from "./enums";
import { eligibilityCriteria } from "./eligibility";
import { opportunities } from "./opportunities";
import { organisations } from "./organisations";
import { eligibilityProfiles } from "./profiles";
import { users } from "./users";

/**
 * Eligibility assessments.
 *
 * An assessment is immutable: it records the outcome, the exact profile
 * version, the opportunity state at the time, the engine version and a hash of
 * the canonical input. Re-running the same inputs produces the same hash and
 * does not create a second row, which makes results reproducible and auditable.
 */
export const eligibilityAssessments = pgTable(
  "eligibility_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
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
    outcome: eligibilityOutcome("outcome").notNull(),
    engineVersion: varchar("engine_version", { length: 20 }).notNull(),
    inputHash: char("input_hash", { length: 64 }).notNull(),
    criteriaTotal: integer("criteria_total").notNull(),
    criteriaSatisfied: integer("criteria_satisfied").notNull(),
    criteriaFailed: integer("criteria_failed").notNull(),
    criteriaUnknown: integer("criteria_unknown").notNull(),
    opportunityStatusAtAssessment: opportunityStatus(
      "opportunity_status_at_assessment",
    ).notNull(),
    closesAtAtAssessment: timestamp("closes_at_at_assessment", { withTimezone: true }),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("eligibility_assessments_input_unique_idx").on(
      table.opportunityId,
      table.profileId,
      table.profileVersion,
      table.engineVersion,
      table.inputHash,
    ),
    index("eligibility_assessments_profile_idx").on(table.profileId, table.evaluatedAt),
    index("eligibility_assessments_opportunity_idx").on(table.opportunityId),
    check(
      "eligibility_assessments_hash_format",
      sql`${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "eligibility_assessments_profile_version_positive",
      sql`${table.profileVersion} > 0`,
    ),
    check(
      "eligibility_assessments_counts_non_negative",
      sql`${table.criteriaTotal} >= 0 and ${table.criteriaSatisfied} >= 0 and ${table.criteriaFailed} >= 0 and ${table.criteriaUnknown} >= 0`,
    ),
    check(
      "eligibility_assessments_owner_identity",
      sql`(${table.ownerType} = 'individual' and ${table.organisationId} is null)
        or (${table.ownerType} = 'organisation' and ${table.organisationId} is not null)`,
    ),
  ],
);

export const eligibilityAssessmentCriteria = pgTable(
  "eligibility_assessment_criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => eligibilityAssessments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    criterionId: uuid("criterion_id").references(() => eligibilityCriteria.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    criterionType: eligibilityCriterionType("criterion_type").notNull(),
    requirement: eligibilityRequirement("requirement").notNull(),
    result: eligibilityCriterionResult("result").notNull(),
    explanation: text("explanation").notNull(),
    evidence: jsonb("evidence"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("eligibility_assessment_criteria_assessment_idx").on(
      table.assessmentId,
      table.sortOrder,
    ),
    check(
      "eligibility_assessment_criteria_explanation_not_blank",
      sql`length(btrim(${table.explanation})) > 0`,
    ),
  ],
);

export type EligibilityAssessment = typeof eligibilityAssessments.$inferSelect;
export type NewEligibilityAssessment = typeof eligibilityAssessments.$inferInsert;
export type EligibilityAssessmentCriterion =
  typeof eligibilityAssessmentCriteria.$inferSelect;
