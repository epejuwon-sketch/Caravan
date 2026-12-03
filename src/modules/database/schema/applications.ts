import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { actorType, applicationStatus } from "./enums";
import { opportunities } from "./opportunities";
import { organisations } from "./organisations";
import { users } from "./users";

/**
 * Application foundation. Status changes are appended to
 * `application_status_history`; there is no external submission, payment or
 * funder integration at this stage.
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
    status: applicationStatus("status").notNull().default("draft"),
    reference: varchar("reference", { length: 120 }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("applications_opportunity_user_unique_idx")
      .on(table.opportunityId, table.ownerUserId)
      .where(sql`${table.ownerUserId} is not null`),
    uniqueIndex("applications_opportunity_organisation_unique_idx")
      .on(table.opportunityId, table.ownerOrganisationId)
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
    check(
      "applications_submitted_at_matches_status",
      sql`${table.status} not in ('submitted', 'under_review', 'successful', 'unsuccessful') or ${table.submittedAt} is not null`,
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
    // Append-only history: a deleted user must not rewrite it, so no cascade.
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "no action",
      onUpdate: "cascade",
    }),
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
  ],
);

export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type ApplicationStatusHistoryRow = typeof applicationStatusHistory.$inferSelect;
