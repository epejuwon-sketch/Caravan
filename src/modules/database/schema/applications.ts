import { sql } from "drizzle-orm";
import {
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

import { eligibilityAssessments } from "./assessments";
import { actorType, applicationActorCapability, applicationStatus } from "./enums";
import { opportunities } from "./opportunities";
import { organisations } from "./organisations";
import { eligibilityProfiles } from "./profiles";
import { readinessAssessments } from "./readiness";
import { users } from "./users";

/**
 * Applications. Status changes are appended to `application_status_history`;
 * there is no external submission, payment or funder integration at this stage,
 * so `submitted_at` records what the applicant told us they did, not a receipt
 * from a funder.
 *
 * The duplicate policy is enforced here: one live application per opportunity
 * per owner. Terminal outcomes (`rejected`, `withdrawn`, `closed`) release the
 * slot, and the next attempt is a new row with `attempt` incremented, so a
 * second submission is explicit rather than silently merged.
 */

export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "restrict", onUpdate: "cascade" }),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    ownerOrganisationId: uuid("owner_organisation_id").references(
      () => organisations.id,
      {
        onDelete: "cascade",
        onUpdate: "cascade",
      },
    ),
    /** The profile the application was prepared against, when one existed. */
    applicantProfileId: uuid("applicant_profile_id").references(
      () => eligibilityProfiles.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    /** The assessments that were current when the application was created. */
    eligibilityAssessmentId: uuid("eligibility_assessment_id").references(
      () => eligibilityAssessments.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    readinessAssessmentId: uuid("readiness_assessment_id").references(
      () => readinessAssessments.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    status: applicationStatus("status").notNull().default("draft"),
    attempt: integer("attempt").notNull().default(1),
    reference: varchar("reference", { length: 120 }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("applications_live_opportunity_user_unique_idx")
      .on(table.opportunityId, table.ownerUserId)
      .where(
        sql`${table.ownerUserId} is not null and ${table.status} not in ('rejected', 'withdrawn', 'closed')`,
      ),
    uniqueIndex("applications_live_opportunity_organisation_unique_idx")
      .on(table.opportunityId, table.ownerOrganisationId)
      .where(
        sql`${table.ownerOrganisationId} is not null and ${table.status} not in ('rejected', 'withdrawn', 'closed')`,
      ),
    uniqueIndex("applications_attempt_unique_idx")
      .on(table.opportunityId, table.ownerUserId, table.attempt)
      .where(sql`${table.ownerUserId} is not null`),
    uniqueIndex("applications_attempt_organisation_unique_idx")
      .on(table.opportunityId, table.ownerOrganisationId, table.attempt)
      .where(sql`${table.ownerOrganisationId} is not null`),
    index("applications_user_status_idx").on(table.ownerUserId, table.status),
    index("applications_organisation_status_idx").on(
      table.ownerOrganisationId,
      table.status,
    ),
    check(
      "applications_single_owner",
      sql`num_nonnulls(${table.ownerUserId}, ${table.ownerOrganisationId}) = 1`,
    ),
    check("applications_attempt_positive", sql`${table.attempt} > 0`),
    check(
      "applications_submitted_at_matches_status",
      sql`${table.status} not in ('submitted', 'acknowledged', 'under_review', 'additional_information_requested', 'interview_or_assessment', 'offer_received', 'awarded', 'rejected') or ${table.submittedAt} is not null`,
    ),
    check(
      "applications_reference_not_blank",
      sql`${table.reference} is null or length(btrim(${table.reference})) > 0`,
    ),
  ],
);

export const applicationStatusHistory = pgTable(
  "application_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    fromStatus: applicationStatus("from_status"),
    toStatus: applicationStatus("to_status").notNull(),
    actorType: actorType("actor_type").notNull(),
    /** Distinguishes an applicant's own action from a reviewer's decision. */
    actorCapability: applicationActorCapability("actor_capability")
      .notNull()
      .default("applicant"),
    // Append-only history: a deleted user must not rewrite it, so no cascade.
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "no action",
      onUpdate: "cascade",
    }),
    /** Why the change happened, in the actor's own words. */
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("application_status_history_application_idx").on(
      table.applicationId,
      table.createdAt,
    ),
    check(
      "application_status_history_change_is_real",
      sql`${table.fromStatus} is null or ${table.fromStatus} <> ${table.toStatus}`,
    ),
    check(
      "application_status_history_user_actor",
      sql`${table.actorType} <> 'user' or ${table.actorUserId} is not null`,
    ),
    check(
      "application_status_history_system_capability",
      sql`${table.actorType} <> 'system' or ${table.actorCapability} = 'system'`,
    ),
  ],
);

export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type ApplicationStatusHistoryRow = typeof applicationStatusHistory.$inferSelect;
