import { sql } from "drizzle-orm";
import {
  char,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  evidenceSourceType,
  evidenceStatus,
  providerStatus,
  providerVerificationStatus,
} from "./enums";
import { countries } from "./geography";
import { providerTypes } from "./reference";

/**
 * Funders and programme operators. A verified provider record means CARAVAN
 * checked the organisation's identity; it does not imply endorsement, and it
 * never implies a partnership.
 */

export const fundingProviders = pgTable(
  "funding_providers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 120 }).notNull(),
    officialName: varchar("official_name", { length: 200 }).notNull(),
    displayName: varchar("display_name", { length: 200 }).notNull(),
    providerTypeSlug: varchar("provider_type_slug", { length: 40 })
      .notNull()
      .references(() => providerTypes.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    officialWebsiteUrl: text("official_website_url").notNull(),
    contactUrl: text("contact_url"),
    countryCode: char("country_code", { length: 2 }).references(() => countries.code, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    description: text("description"),
    /** Lowercased, punctuation-free name used only for duplicate detection. */
    normalisedName: varchar("normalised_name", { length: 200 }).notNull(),
    status: providerStatus("status").notNull().default("active"),
    geographicCoverage: text("geographic_coverage"),
    /** Set when the record looks like a duplicate; never merged automatically. */
    duplicateOfProviderId: uuid("duplicate_of_provider_id"),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    verificationStatus: providerVerificationStatus("verification_status")
      .notNull()
      .default("unverified"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("funding_providers_slug_unique_idx").on(table.slug),
    uniqueIndex("funding_providers_official_name_unique_idx").on(
      sql`lower(${table.officialName})`,
    ),
    index("funding_providers_country_type_idx").on(
      table.countryCode,
      table.providerTypeSlug,
    ),
    index("funding_providers_normalised_name_idx").on(table.normalisedName),
    index("funding_providers_status_idx").on(table.status, table.officialName),
    foreignKey({
      name: "funding_providers_duplicate_of_fk",
      columns: [table.duplicateOfProviderId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    check("funding_providers_slug_format", sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*$'`),
    check(
      "funding_providers_names_not_blank",
      sql`length(btrim(${table.officialName})) > 0 and length(btrim(${table.displayName})) > 0`,
    ),
    check(
      "funding_providers_website_scheme",
      sql`${table.officialWebsiteUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "funding_providers_contact_url_scheme",
      sql`${table.contactUrl} is null or ${table.contactUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "funding_providers_normalised_name_matches",
      sql`${table.normalisedName} = lower(regexp_replace(btrim(${table.officialName}), '[^a-zA-Z0-9]+', '', 'g'))`,
    ),
    check(
      "funding_providers_not_own_duplicate",
      sql`${table.duplicateOfProviderId} is null or ${table.duplicateOfProviderId} <> ${table.id}`,
    ),
  ],
);

export type FundingProvider = typeof fundingProviders.$inferSelect;
export type NewFundingProvider = typeof fundingProviders.$inferInsert;

/**
 * Where CARAVAN found the provider's own details. Provider identity is a claim
 * like any other, so the citation is stored separately from the provider row.
 */
export const providerSources = pgTable(
  "provider_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => fundingProviders.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    sourceUrl: text("source_url").notNull(),
    sourceTitle: varchar("source_title", { length: 300 }).notNull(),
    sourceType: evidenceSourceType("source_type").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).notNull(),
    status: evidenceStatus("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("provider_sources_provider_url_unique_idx").on(
      table.providerId,
      table.sourceUrl,
    ),
    index("provider_sources_provider_idx").on(table.providerId, table.status),
    check(
      "provider_sources_url_scheme",
      sql`${table.sourceUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "provider_sources_title_not_blank",
      sql`length(btrim(${table.sourceTitle})) > 0`,
    ),
    check(
      "provider_sources_checked_after_retrieval",
      sql`${table.lastCheckedAt} >= ${table.retrievedAt}`,
    ),
  ],
);

export type ProviderSource = typeof providerSources.$inferSelect;
export type NewProviderSource = typeof providerSources.$inferInsert;
