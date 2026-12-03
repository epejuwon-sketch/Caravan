import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Controlled vocabularies. Slugs are the primary keys so that the same stable
 * identifier is used in URLs, seeds and foreign keys. Values are seeded in
 * `src/modules/database/seed/reference-data.ts`; nothing accepts a client
 * supplied label as a vocabulary entry.
 */

export const applicantTypes = pgTable(
  "applicant_types",
  {
    slug: varchar("slug", { length: 40 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("applicant_types_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("applicant_types_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const organisationTypes = pgTable(
  "organisation_types",
  {
    slug: varchar("slug", { length: 40 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("organisation_types_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("organisation_types_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const providerTypes = pgTable(
  "provider_types",
  {
    slug: varchar("slug", { length: 40 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("provider_types_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("provider_types_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const businessStages = pgTable(
  "business_stages",
  {
    slug: varchar("slug", { length: 40 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("business_stages_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("business_stages_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const sectors = pgTable(
  "sectors",
  {
    slug: varchar("slug", { length: 40 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("sectors_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("sectors_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const documentCategories = pgTable(
  "document_categories",
  {
    slug: varchar("slug", { length: 40 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("document_categories_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("document_categories_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const fundingCategories = pgTable(
  "funding_categories",
  {
    slug: varchar("slug", { length: 48 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description").notNull(),
    parentSlug: varchar("parent_slug", { length: 48 }).references(
      (): AnyPgColumn => fundingCategories.slug,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("funding_categories_slug_format", sql`${table.slug} ~ '^[a-z][a-z0-9-]*$'`),
    uniqueIndex("funding_categories_name_unique_idx").on(sql`lower(${table.name})`),
    index("funding_categories_parent_idx").on(table.parentSlug),
    check(
      "funding_categories_not_own_parent",
      sql`${table.parentSlug} is null or ${table.parentSlug} <> ${table.slug}`,
    ),
  ],
);

export type ApplicantType = typeof applicantTypes.$inferSelect;
export type OrganisationType = typeof organisationTypes.$inferSelect;
export type ProviderType = typeof providerTypes.$inferSelect;
export type BusinessStage = typeof businessStages.$inferSelect;
export type Sector = typeof sectors.$inferSelect;
export type DocumentCategory = typeof documentCategories.$inferSelect;
export type FundingCategory = typeof fundingCategories.$inferSelect;
