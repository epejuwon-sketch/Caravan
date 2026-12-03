import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  membershipRole,
  membershipStatus,
  organisationSize,
  organisationStatus,
  registrationStatus,
} from "./enums";
import { administrativeRegions, cities, countries } from "./geography";
import { organisationTypes, sectors } from "./reference";
import { users } from "./users";

/**
 * Organisations are first-class entities, independent of any individual user.
 * Registration identifiers are private: they are never part of a public
 * response and no public read path selects them.
 */

export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    legalName: varchar("legal_name", { length: 200 }).notNull(),
    displayName: varchar("display_name", { length: 200 }).notNull(),
    organisationTypeSlug: varchar("organisation_type_slug", { length: 40 })
      .notNull()
      .references(() => organisationTypes.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    countryCode: char("country_code", { length: 2 })
      .notNull()
      .references(() => countries.code, { onDelete: "restrict", onUpdate: "cascade" }),
    regionId: uuid("region_id").references(() => administrativeRegions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    cityId: uuid("city_id").references(() => cities.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    websiteUrl: text("website_url"),
    registrationStatus: registrationStatus("registration_status")
      .notNull()
      .default("unknown"),
    registrationIdentifier: varchar("registration_identifier", { length: 120 }),
    sectorSlug: varchar("sector_slug", { length: 40 }).references(() => sectors.slug, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    sizeCategory: organisationSize("size_category"),
    description: text("description"),
    status: organisationStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    index("organisations_country_type_idx").on(
      table.countryCode,
      table.organisationTypeSlug,
    ),
    uniqueIndex("organisations_legal_name_country_unique_idx").on(
      table.countryCode,
      sql`lower(${table.legalName})`,
    ),
    check(
      "organisations_names_not_blank",
      sql`length(btrim(${table.legalName})) > 0 and length(btrim(${table.displayName})) > 0`,
    ),
    check(
      "organisations_website_scheme",
      sql`${table.websiteUrl} is null or ${table.websiteUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "organisations_archived_at_matches_status",
      sql`(${table.status} = 'archived') = (${table.archivedAt} is not null)`,
    ),
    check(
      "organisations_registration_identifier_not_blank",
      sql`${table.registrationIdentifier} is null or length(btrim(${table.registrationIdentifier})) > 0`,
    ),
  ],
);

export const organisationMemberships = pgTable(
  "organisation_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade", onUpdate: "cascade" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    invitedEmail: varchar("invited_email", { length: 320 }),
    role: membershipRole("role").notNull(),
    status: membershipStatus("status").notNull().default("invited"),
    invitedByUserId: uuid("invited_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("organisation_memberships_org_user_unique_idx")
      .on(table.organisationId, table.userId)
      .where(sql`${table.userId} is not null`),
    uniqueIndex("organisation_memberships_org_invite_unique_idx")
      .on(table.organisationId, sql`lower(${table.invitedEmail})`)
      .where(sql`${table.invitedEmail} is not null`),
    uniqueIndex("organisation_memberships_single_active_owner_idx")
      .on(table.organisationId)
      .where(sql`${table.role} = 'owner' and ${table.status} = 'active'`),
    index("organisation_memberships_user_idx").on(table.userId, table.status),
    check(
      "organisation_memberships_identity_present",
      sql`${table.userId} is not null or ${table.invitedEmail} is not null`,
    ),
    check(
      "organisation_memberships_invited_email_shape",
      sql`${table.invitedEmail} is null or ${table.invitedEmail} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`,
    ),
    check(
      "organisation_memberships_active_requires_user",
      sql`${table.status} <> 'active' or ${table.userId} is not null`,
    ),
    check(
      "organisation_memberships_joined_at_matches_status",
      sql`${table.status} <> 'active' or ${table.joinedAt} is not null`,
    ),
  ],
);

export type Organisation = typeof organisations.$inferSelect;
export type NewOrganisation = typeof organisations.$inferInsert;
export type OrganisationMembership = typeof organisationMemberships.$inferSelect;
export type NewOrganisationMembership = typeof organisationMemberships.$inferInsert;
