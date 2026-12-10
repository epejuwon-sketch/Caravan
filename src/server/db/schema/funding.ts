import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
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
  actorType,
  applicantType,
  dataConfidence,
  eligibilityKind,
  fundingCertainty,
  fundingModel,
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
    /** A single confirmed award amount, used instead of a range. */
    amountFixed: numeric('amount_fixed', { precision: 18, scale: 2 }),
    /** True when the amount is an indicative range inferred from published text. */
    amountIsEstimate: boolean('amount_is_estimate').notNull().default(false),
    /** Confirmed, estimated or unknown. Never inferred: unknown stays unknown. */
    fundingCertainty: fundingCertainty('funding_certainty').notNull().default('unknown'),
    fundingModel: fundingModel('funding_model'),
    /** Equity taken by the funder, when the programme states it. */
    equityPercent: numeric('equity_percent', { precision: 5, scale: 2 }),
    loanInterestRatePercent: numeric('loan_interest_rate_percent', { precision: 5, scale: 2 }),
    loanRepaymentTerms: text('loan_repayment_terms'),
    disbursementSchedule: text('disbursement_schedule'),
    /** Total programme budget, which is not the same as the award amount. */
    programmeBudgetAmount: numeric('programme_budget_amount', { precision: 18, scale: 2 }),
    programmeBudgetCurrencyCode: char('programme_budget_currency_code', { length: 3 }).references(
      () => currencies.code,
      { onDelete: 'restrict' },
    ),
    awardsAvailable: integer('awards_available'),
    fundingDurationMonths: integer('funding_duration_months'),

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
    /** IANA timezone the provider uses for its deadline, when stated. */
    deadlineTimezone: text('deadline_timezone'),

    officialUrl: text('official_url').notNull(),
    verificationStatus: verificationStatus('verification_status').notNull().default('unverified'),
    publicationStatus: publicationStatus('publication_status').notNull().default('draft'),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    verificationNotes: text('verification_notes'),
    /** Staff assessment of how reliable this record is. Never a substitute for verification. */
    dataConfidence: dataConfidence('data_confidence').notNull().default('unknown'),

    /** AI-generated summary. Never satisfies verification or publication on its own. */
    aiSummary: text('ai_summary'),
    aiSummaryGeneratedAt: timestamp('ai_summary_generated_at', { withTimezone: true }),

    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reviewNotes: text('review_notes'),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
    withdrawnReason: text('withdrawn_reason'),
    expiredAt: timestamp('expired_at', { withTimezone: true }),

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
      sql`(${t.amountMin} is null and ${t.amountMax} is null and ${t.amountFixed} is null) or ${t.currencyCode} is not null`,
    ),
    check(
      'opportunities_fixed_amount_excludes_range',
      sql`${t.amountFixed} is null or (${t.amountMin} is null and ${t.amountMax} is null)`,
    ),
    check(
      'opportunities_amounts_positive',
      sql`(${t.amountFixed} is null or ${t.amountFixed} > 0)`,
    ),
    check(
      'opportunities_programme_budget_requires_currency',
      sql`${t.programmeBudgetAmount} is null or (${t.programmeBudgetCurrencyCode} is not null and ${t.programmeBudgetAmount} >= 0)`,
    ),
    check(
      'opportunities_equity_percent_range',
      sql`${t.equityPercent} is null or (${t.equityPercent} >= 0 and ${t.equityPercent} <= 100)`,
    ),
    check(
      'opportunities_interest_rate_range',
      sql`${t.loanInterestRatePercent} is null or (${t.loanInterestRatePercent} >= 0 and ${t.loanInterestRatePercent} <= 100)`,
    ),
    check(
      'opportunities_awards_available_non_negative',
      sql`${t.awardsAvailable} is null or ${t.awardsAvailable} >= 0`,
    ),
    check(
      'opportunities_funding_duration_positive',
      sql`${t.fundingDurationMonths} is null or ${t.fundingDurationMonths} > 0`,
    ),
    // New lifecycle states are compared as text so the constraint does not depend
    // on enum values added in the same migration.
    check(
      'opportunities_withdrawn_requires_reason',
      sql`${t.publicationStatus}::text <> 'withdrawn' or (${t.withdrawnReason} is not null and ${t.withdrawnAt} is not null)`,
    ),
    check(
      'opportunities_expired_requires_timestamp',
      sql`${t.publicationStatus}::text <> 'expired' or ${t.expiredAt} is not null`,
    ),
    check(
      'opportunities_reviewed_requires_reviewer',
      sql`${t.publicationStatus}::text not in ('published', 'rejected') or ${t.reviewedAt} is not null`,
    ),
    check(
      'opportunities_dates_ordered',
      sql`${t.opensAt} is null or ${t.closesAt} is null or ${t.closesAt} > ${t.opensAt}`,
    ),
    check('opportunities_official_url_scheme', sql`${t.officialUrl} ~* '^https?://'`),
    check(
      'opportunities_deadline_timezone_present',
      sql`${t.deadlineTimezone} is null or length(${t.deadlineTimezone}) between 3 and 64`,
    ),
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
    /** Human-readable explanation of what the requirement means. */
    description: text('description'),
    isMandatory: boolean('is_mandatory').notNull().default(true),
    /** Exclusion rules disqualify an applicant who matches them. */
    isExclusion: boolean('is_exclusion').notNull().default(false),
    /** Machine-readable value for matching, e.g. {"countryCodes":["NG","GH"]}. */
    structured: jsonb('structured').$type<Record<string, unknown> | null>(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('eligibility_requirements_opportunity_idx').on(t.opportunityId, t.sortOrder),
    check(
      'eligibility_requirements_not_both_mandatory_and_exclusion',
      sql`not (${t.isExclusion} and ${t.isMandatory})`,
    ),
  ],
);

/**
 * Append-only change history for an opportunity. Every lifecycle transition and
 * every field change writes one row, so staff can see what changed, when and by
 * whom without relying on the general audit log alone.
 */
export const opportunityRevisions = pgTable(
  'opportunity_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    actorType: actorType('actor_type').notNull().default('user'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** created | updated | submitted | approved | rejected | withdrawn | expired | verified | eligibility_updated | taxonomy */
    action: text('action').notNull(),
    fromStatus: publicationStatus('from_status'),
    toStatus: publicationStatus('to_status'),
    changedFields: text('changed_fields')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Redacted after-values for the changed fields only. */
    snapshot: jsonb('snapshot')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('opportunity_revisions_opportunity_idx').on(t.opportunityId, t.createdAt),
    check('opportunity_revisions_action_present', sql`length(${t.action}) between 2 and 40`),
  ],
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
