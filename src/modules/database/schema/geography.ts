import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Geographic and currency reference data.
 *
 * `countries` uses ISO 3166-1 alpha-2 codes. Administrative divisions are
 * modelled generically: a country may have no regions, one level of regions, or
 * regions nested through `parentId`. Cities optionally belong to a region.
 */

export const countries = pgTable(
  "countries",
  {
    code: char("code", { length: 2 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    defaultCurrencyCode: char("default_currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("countries_code_uppercase", sql`${table.code} ~ '^[A-Z]{2}$'`),
    uniqueIndex("countries_name_unique_idx").on(sql`lower(${table.name})`),
  ],
);

export const currencies = pgTable(
  "currencies",
  {
    code: char("code", { length: 3 }).primaryKey(),
    name: varchar("name", { length: 80 }).notNull(),
    minorUnit: smallint("minor_unit").notNull(),
    symbol: varchar("symbol", { length: 8 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("currencies_code_uppercase", sql`${table.code} ~ '^[A-Z]{3}$'`),
    check("currencies_minor_unit_range", sql`${table.minorUnit} between 0 and 4`),
  ],
);

export const administrativeRegions = pgTable(
  "administrative_regions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    countryCode: char("country_code", { length: 2 })
      .notNull()
      .references(() => countries.code, { onDelete: "restrict", onUpdate: "cascade" }),
    code: varchar("code", { length: 20 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    kind: varchar("kind", { length: 32 }).notNull().default("state"),
    parentId: uuid("parent_id").references((): AnyPgColumn => administrativeRegions.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("administrative_regions_country_code_unique_idx").on(
      table.countryCode,
      table.code,
    ),
    index("administrative_regions_country_idx").on(table.countryCode, table.name),
    check(
      "administrative_regions_kind_allowed",
      sql`${table.kind} in ('state', 'province', 'region', 'federal_capital_territory', 'county', 'district')`,
    ),
    check(
      "administrative_regions_not_own_parent",
      sql`${table.parentId} is null or ${table.parentId} <> ${table.id}`,
    ),
  ],
);

export const cities = pgTable(
  "cities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    countryCode: char("country_code", { length: 2 })
      .notNull()
      .references(() => countries.code, { onDelete: "restrict", onUpdate: "cascade" }),
    regionId: uuid("region_id").references(() => administrativeRegions.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    name: varchar("name", { length: 120 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("cities_region_idx").on(table.regionId, table.name),
    index("cities_country_idx").on(table.countryCode, table.name),
    uniqueIndex("cities_country_region_name_unique_idx")
      .on(table.countryCode, table.regionId, sql`lower(${table.name})`)
      .where(sql`${table.regionId} is not null`),
    uniqueIndex("cities_country_name_without_region_unique_idx")
      .on(table.countryCode, sql`lower(${table.name})`)
      .where(sql`${table.regionId} is null`),
    check("cities_name_not_blank", sql`length(btrim(${table.name})) > 0`),
  ],
);

export type Country = typeof countries.$inferSelect;
export type Currency = typeof currencies.$inferSelect;
export type AdministrativeRegion = typeof administrativeRegions.$inferSelect;
export type City = typeof cities.$inferSelect;
