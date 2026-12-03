import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { applicantProfileStatus, userStatus } from "./enums";
import { administrativeRegions, cities, countries } from "./geography";
import { applicantTypes, fundingCategories } from "./reference";

/**
 * Identity and applicant profile.
 *
 * `users` holds identity only. Authentication (credentials, sessions, tokens)
 * belongs to P05 and is deliberately absent. Applicant-specific facts live in
 * `applicant_profiles`, one row per user.
 */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: varchar("email", { length: 320 }).notNull(),
    emailNormalized: varchar("email_normalized", { length: 320 }).notNull(),
    displayName: varchar("display_name", { length: 120 }),
    status: userStatus("status").notNull().default("active"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    preferredLocale: varchar("preferred_locale", { length: 35 }).notNull().default("en"),
    preferredCountryCode: char("preferred_country_code", { length: 2 }).references(
      () => countries.code,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    timezone: varchar("timezone", { length: 64 }).notNull().default("Africa/Lagos"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("users_email_normalized_unique_idx").on(table.emailNormalized),
    index("users_status_idx").on(table.status, table.createdAt),
    check(
      "users_email_normalized_matches_email",
      sql`lower(btrim(${table.email})) = ${table.emailNormalized}`,
    ),
    check(
      "users_email_normalized_is_lowercase",
      sql`${table.emailNormalized} = lower(${table.emailNormalized})`,
    ),
    check(
      "users_email_shape",
      sql`${table.emailNormalized} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`,
    ),
    check(
      "users_deleted_at_matches_status",
      sql`(${table.status} = 'deleted') = (${table.deletedAt} is not null)`,
    ),
    check(
      "users_display_name_not_blank",
      sql`${table.displayName} is null or length(btrim(${table.displayName})) > 0`,
    ),
  ],
);

export const applicantProfiles = pgTable(
  "applicant_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    applicantTypeSlug: varchar("applicant_type_slug", { length: 40 })
      .notNull()
      .references(() => applicantTypes.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    countryCode: char("country_code", { length: 2 }).references(() => countries.code, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    regionId: uuid("region_id").references(() => administrativeRegions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    cityId: uuid("city_id").references(() => cities.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    headline: varchar("headline", { length: 160 }),
    background: text("background"),
    completionStatus: applicantProfileStatus("completion_status")
      .notNull()
      .default("incomplete"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("applicant_profiles_user_unique_idx").on(table.userId),
    index("applicant_profiles_type_country_idx").on(
      table.applicantTypeSlug,
      table.countryCode,
    ),
    check(
      "applicant_profiles_headline_not_blank",
      sql`${table.headline} is null or length(btrim(${table.headline})) > 0`,
    ),
  ],
);

export const applicantProfileCategories = pgTable(
  "applicant_profile_categories",
  {
    profileId: uuid("profile_id")
      .notNull()
      .references(() => applicantProfiles.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    categorySlug: varchar("category_slug", { length: 48 })
      .notNull()
      .references(() => fundingCategories.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.profileId, table.categorySlug] }),
    index("applicant_profile_categories_category_idx").on(table.categorySlug),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type ApplicantProfile = typeof applicantProfiles.$inferSelect;
export type NewApplicantProfile = typeof applicantProfiles.$inferInsert;
