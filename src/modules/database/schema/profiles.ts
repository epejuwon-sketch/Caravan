import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  applicantProfileStatus,
  organisationSize,
  profileFieldState,
  profileOwnerType,
  registrationStatus,
} from "./enums";
import { administrativeRegions, cities, countries } from "./geography";
import { organisations } from "./organisations";
import { applicantTypes, businessStages, sectors } from "./reference";
import { users } from "./users";

/**
 * Applicant eligibility profiles.
 *
 * A profile is either an individual's (one per user) or an organisation's (one
 * per organisation). Values are stored only when the applicant supplied them;
 * an explicit "unknown" or "not applicable" is recorded in
 * `eligibility_profile_field_states` and is never read as a confirmed value.
 *
 * Every write that changes a value increments `version` and appends an
 * immutable snapshot to `eligibility_profile_versions`, so an assessment can
 * name the exact profile state it evaluated.
 */
export const eligibilityProfiles = pgTable(
  "eligibility_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerType: profileOwnerType("owner_type").notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    organisationId: uuid("organisation_id").references(() => organisations.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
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
    industrySectorSlug: varchar("industry_sector_slug", { length: 40 }).references(
      () => sectors.slug,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    businessStageSlug: varchar("business_stage_slug", { length: 40 }).references(
      () => businessStages.slug,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    organisationSize: organisationSize("organisation_size"),
    educationLevel: varchar("education_level", { length: 60 }),
    professionalCategory: varchar("professional_category", { length: 80 }),
    yearEstablished: integer("year_established"),
    registrationStatus: registrationStatus("registration_status"),
    fundingObjectives: text("funding_objectives")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    version: integer("version").notNull().default(1),
    completeness: applicantProfileStatus("completeness").notNull().default("incomplete"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("eligibility_profiles_user_unique_idx")
      .on(table.userId)
      .where(sql`${table.userId} is not null`),
    uniqueIndex("eligibility_profiles_organisation_unique_idx")
      .on(table.organisationId)
      .where(sql`${table.organisationId} is not null`),
    index("eligibility_profiles_owner_idx").on(table.ownerType, table.countryCode),
    check(
      "eligibility_profiles_owner_identity",
      sql`(${table.ownerType} = 'individual' and ${table.userId} is not null and ${table.organisationId} is null)
        or (${table.ownerType} = 'organisation' and ${table.organisationId} is not null and ${table.userId} is null)`,
    ),
    check("eligibility_profiles_version_positive", sql`${table.version} > 0`),
    check(
      "eligibility_profiles_year_established_range",
      sql`${table.yearEstablished} is null or (${table.yearEstablished} between 1900 and 2100)`,
    ),
    check(
      "eligibility_profiles_objectives_bounded",
      sql`cardinality(${table.fundingObjectives}) <= 10`,
    ),
  ],
);

export const eligibilityProfileSectors = pgTable(
  "eligibility_profile_sectors",
  {
    profileId: uuid("profile_id")
      .notNull()
      .references(() => eligibilityProfiles.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    sectorSlug: varchar("sector_slug", { length: 40 })
      .notNull()
      .references(() => sectors.slug, { onDelete: "restrict", onUpdate: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.profileId, table.sectorSlug] }),
    index("eligibility_profile_sectors_sector_idx").on(table.sectorSlug),
  ],
);

export const eligibilityProfileFieldStates = pgTable(
  "eligibility_profile_field_states",
  {
    profileId: uuid("profile_id")
      .notNull()
      .references(() => eligibilityProfiles.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    fieldName: varchar("field_name", { length: 60 }).notNull(),
    state: profileFieldState("state").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.profileId, table.fieldName] }),
    check(
      "eligibility_profile_field_states_name_format",
      sql`${table.fieldName} ~ '^[a-z][a-z0-9_]*$'`,
    ),
  ],
);

export const eligibilityProfileVersions = pgTable(
  "eligibility_profile_versions",
  {
    profileId: uuid("profile_id")
      .notNull()
      .references(() => eligibilityProfiles.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.profileId, table.version] }),
    check("eligibility_profile_versions_version_positive", sql`${table.version} > 0`),
  ],
);

export type EligibilityProfile = typeof eligibilityProfiles.$inferSelect;
export type NewEligibilityProfile = typeof eligibilityProfiles.$inferInsert;
export type EligibilityProfileVersion = typeof eligibilityProfileVersions.$inferSelect;
