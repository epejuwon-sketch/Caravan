import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { countries, currencies, opportunityCategories, regions } from './reference';
import { users } from './identity';
import {
  applicantType,
  eligibilityKind,
  fundingType,
  geographicScope,
  providerType,
  publicationStatus,
  sourceKind,
  verificationMethod,
  verificationResult,
  verificationStatus,
} from './enums';

/** Organisations or institutions that offer funding. */
export const fundingProviders = pgTable(
  'funding_providers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    type: providerType('type').notNull(),
    countryCode: char('country_code', { length: 2 }).references(() => countries.code, {
      onDelete: 'restrict',
    }),
    websiteUrl: text('website_url'),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('funding_providers_slug_key').on(t.slug),
    check(
      'funding_providers_website_scheme',
      sql`${t.websiteUrl} is null or ${t.websiteUrl} ~* '^https?://'`,
    ),
  ],
);

/**
 * A provenance record for where an opportunity was discovered. Every opportunity
 * must trace back to a source so verification can be audited.
 */
export const opportunitySources = pgTable(
  'opportunity_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    providerId: uuid('provider_id').references(() => fundingProviders.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    kind: sourceKind('kind').notNull(),
    url: text('url').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('opportunity_sources_provider_idx').on(t.providerId),
    check('opportunity_sources_url_scheme', sql`${t.url} ~* '^https?://'`),
  ],
);

export const opportunities = pgTable(
  'opportunities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    description: text('description'),
    fundingType: fundingType('funding_type').notNull(),
    categoryId: uuid('category_id').references(() => opportunityCategories.id, {
      onDelete: 'set null',
    }),
    providerId: uuid('provider_id').references(() => fundingProviders.id, { onDelete: 'set null' }),
    sourceId: uuid('source_id').references(() => opportunitySources.id, { onDelete: 'set null' }),

    currencyCode: char('currency_code', { length: 3 }).references(() => currencies.code, {
      onDelete: 'restrict',
    }),
    amountMin: numeric('amount_min', { precision: 18, scale: 2 }),
    amountMax: numeric('amount_max', { precision: 18, scale: 2 }),
    /** True when the amount is an indicative range inferred from published text. */
    amountIsEstimate: boolean('amount_is_estimate').notNull().default(false),

    geographicScope: geographicScope('geographic_scope').notNull().default('national'),
    countryCode: char('country_code', { length: 2 }).references(() => countries.code, {
      onDelete: 'restrict',
    }),
    regionCode: text('region_code').references(() => regions.code, { onDelete: 'restrict' }),
    applicantTypes: applicantType('applicant_types')
      .array()
      .notNull()
      .default(sql`'{}'::applicant_type[]`),

    eligibilitySummary: text('eligibility_summary'),
    opensAt: timestamp('opens_at', { withTimezone: true }),
    closesAt: timestamp('closes_at', { withTimezone: true }),

    officialUrl: text('official_url').notNull(),
    verificationStatus: verificationStatus('verification_status').notNull().default('unverified'),
    publicationStatus: publicationStatus('publication_status').notNull().default('draft'),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    publishedAt: timestamp('published_at', { withTimezone: true }),

    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('opportunities_slug_key').on(t.slug),
    index('opportunities_publication_idx').on(t.publicationStatus, t.deletedAt),
    index('opportunities_closes_at_idx').on(t.closesAt),
    index('opportunities_funding_type_idx').on(t.fundingType),
    index('opportunities_country_idx').on(t.countryCode),
    index('opportunities_applicant_types_idx').using('gin', t.applicantTypes),

    check('opportunities_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      'opportunities_amount_range',
      sql`${t.amountMin} is null or ${t.amountMax} is null or ${t.amountMax} >= ${t.amountMin}`,
    ),
    check(
      'opportunities_amounts_non_negative',
      sql`(${t.amountMin} is null or ${t.amountMin} >= 0) and (${t.amountMax} is null or ${t.amountMax} >= 0)`,
    ),
    check(
      'opportunities_amount_requires_currency',
      sql`(${t.amountMin} is null and ${t.amountMax} is null) or ${t.currencyCode} is not null`,
    ),
    check(
      'opportunities_dates_ordered',
      sql`${t.opensAt} is null or ${t.closesAt} is null or ${t.closesAt} > ${t.opensAt}`,
    ),
    check('opportunities_official_url_scheme', sql`${t.officialUrl} ~* '^https?://'`),
    // Governance guardrail: nothing may be published before human verification.
    check(
      'opportunities_published_requires_verification',
      sql`${t.publicationStatus} <> 'published' or (${t.verificationStatus} = 'verified' and ${t.lastVerifiedAt} is not null)`,
    ),
  ],
);

export const eligibilityRequirements = pgTable(
  'eligibility_requirements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    kind: eligibilityKind('kind').notNull(),
    label: text('label').notNull(),
    description: text('description'),
    isMandatory: boolean('is_mandatory').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('eligibility_requirements_opportunity_idx').on(t.opportunityId, t.sortOrder)],
);

/** Append-only audit of how and when an opportunity's source was checked. */
export const sourceVerifications = pgTable(
  'source_verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id').references(() => opportunitySources.id, { onDelete: 'set null' }),
    method: verificationMethod('method').notNull(),
    result: verificationResult('result').notNull().default('pending'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    checkedByUserId: uuid('checked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    evidenceUrl: text('evidence_url'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('source_verifications_opportunity_idx').on(t.opportunityId, t.createdAt),
    check(
      'source_verifications_evidence_scheme',
      sql`${t.evidenceUrl} is null or ${t.evidenceUrl} ~* '^https?://'`,
    ),
  ],
);
