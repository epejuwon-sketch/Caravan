import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { fundingType, subscriptionTier } from './enums';

/**
 * Reference data: regions, currencies, countries, opportunity categories and
 * subscription plan definitions. Reference rows are managed by CARAVAN staff and
 * are not user-owned.
 */

export const regions = pgTable('regions', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const currencies = pgTable(
  'currencies',
  {
    code: char('code', { length: 3 }).primaryKey(),
    name: text('name').notNull(),
    symbol: text('symbol'),
    minorUnits: smallint('minor_units').notNull().default(2),
  },
  (t) => [check('currencies_minor_units_range', sql`${t.minorUnits} between 0 and 4`)],
);

export const countries = pgTable(
  'countries',
  {
    code: char('code', { length: 2 }).primaryKey(),
    name: text('name').notNull(),
    regionCode: text('region_code').references(() => regions.code, { onDelete: 'restrict' }),
    currencyCode: char('currency_code', { length: 3 }).references(() => currencies.code, {
      onDelete: 'restrict',
    }),
    isActive: boolean('is_active').notNull().default(true),
    /** True for the markets CARAVAN actively launches in (Nigeria first). */
    isLaunchMarket: boolean('is_launch_market').notNull().default(false),
  },
  (t) => [
    index('countries_region_idx').on(t.regionCode),
    check('countries_code_uppercase', sql`${t.code} = upper(${t.code})`),
  ],
);

export const opportunityCategories = pgTable(
  'opportunity_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    parentId: uuid('parent_id').references((): AnyPgColumn => opportunityCategories.id, {
      onDelete: 'set null',
    }),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('opportunity_categories_slug_key').on(t.slug),
    index('opportunity_categories_parent_idx').on(t.parentId),
    check('opportunity_categories_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

/**
 * Presentation and availability for each funding type. The enum remains the
 * vocabulary; this table carries the label, description, status and ordering
 * that staff manage without a code change.
 */
export const fundingTypeDefinitions = pgTable(
  'funding_type_definitions',
  {
    code: fundingType('code').primaryKey(),
    label: text('label').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('funding_type_definitions_active_idx').on(t.isActive, t.sortOrder)],
);

export const subscriptionPlans = pgTable(
  'subscription_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    tier: subscriptionTier('tier').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** Null until commercial pricing is approved; billing is not active. */
    monthlyPriceMinor: integer('monthly_price_minor'),
    currencyCode: char('currency_code', { length: 3 }).references(() => currencies.code, {
      onDelete: 'restrict',
    }),
    features: jsonb('features')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('subscription_plans_code_key').on(t.code),
    check(
      'subscription_plans_price_non_negative',
      sql`${t.monthlyPriceMinor} is null or ${t.monthlyPriceMinor} >= 0`,
    ),
  ],
);
