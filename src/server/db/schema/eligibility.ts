import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { countries, currencies, regions } from './reference';
import { organisations, users } from './identity';
import { opportunities } from './funding';
import { aurielaConversations } from './auriela';
import { applicantType, businessStage } from './enums';

/** How a profile's legal registration stands. Unknown is a real answer, not a gap. */
export const profileRegistrationStatus = pgEnum('profile_registration_status', [
  'registered',
  'in_progress',
  'unregistered',
  'unknown',
]);

/**
 * The engine's verdict on one opportunity. `conflicts` means a stated mandatory
 * requirement is explicitly not met; `unknown` means the profile cannot answer it.
 */
export const eligibilityOutcome = pgEnum('eligibility_outcome', [
  'meets',
  'unknown',
  'needs_review',
  'conflicts',
]);

/**
 * An applicant profile belongs to one user. When `organisationId` is set it
 * describes that organisation instead, and only active members can reach it.
 * The same user may hold one personal profile and one profile per organisation.
 */
export const applicantProfiles = pgTable(
  'applicant_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'cascade',
    }),
    applicantType: applicantType('applicant_type').notNull(),
    countryCode: char('country_code', { length: 2 })
      .notNull()
      .references(() => countries.code, { onDelete: 'restrict' }),
    regionCode: text('region_code').references(() => regions.code, { onDelete: 'restrict' }),

    legalStructure: text('legal_structure'),
    registrationStatus: profileRegistrationStatus('registration_status')
      .notNull()
      .default('unknown'),
    registrationTypes: text('registration_types')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    foundedYear: smallint('founded_year'),
    businessStage: businessStage('business_stage'),
    sectors: text('sectors')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    teamSize: integer('team_size'),

    /** Only evaluated when `useFinancialsForMatching` is on. */
    annualRevenueAmount: numeric('annual_revenue_amount', { precision: 18, scale: 2 }),
    annualRevenueCurrencyCode: char('annual_revenue_currency_code', { length: 3 }).references(
      () => currencies.code,
      { onDelete: 'restrict' },
    ),
    coFundingCapacityPercent: smallint('co_funding_capacity_percent'),

    educationLevel: text('education_level'),
    certifications: text('certifications')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    projectThemes: text('project_themes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    fundingPurpose: text('funding_purpose'),
    /** Only meaningful for individual applicants; used by applicant_age rules. */
    ageYears: smallint('age_years'),

    /** The applicant can switch matching off without deleting what they entered. */
    matchingEnabled: boolean('matching_enabled').notNull().default(true),
    useFinancialsForMatching: boolean('use_financials_for_matching').notNull().default(false),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // A partial index pair, because PostgreSQL treats NULLs as distinct in a
    // plain unique index and a user would end up with two personal profiles.
    uniqueIndex('applicant_profiles_personal_key')
      .on(t.userId)
      .where(sql`${t.organisationId} is null`),
    uniqueIndex('applicant_profiles_organisation_key')
      .on(t.organisationId)
      .where(sql`${t.organisationId} is not null`),
    index('applicant_profiles_user_idx').on(t.userId),
    check(
      'applicant_profiles_founded_year_range',
      sql`${t.foundedYear} is null or ${t.foundedYear} between 1900 and 2100`,
    ),
    check(
      'applicant_profiles_team_size_range',
      sql`${t.teamSize} is null or ${t.teamSize} between 0 and 1000000`,
    ),
    check(
      'applicant_profiles_age_range',
      sql`${t.ageYears} is null or ${t.ageYears} between 16 and 120`,
    ),
    check(
      'applicant_profiles_co_funding_range',
      sql`${t.coFundingCapacityPercent} is null or ${t.coFundingCapacityPercent} between 0 and 100`,
    ),
    check(
      'applicant_profiles_revenue_pair',
      sql`(${t.annualRevenueAmount} is null) = (${t.annualRevenueCurrencyCode} is null)`,
    ),
    check(
      'applicant_profiles_funding_purpose_length',
      sql`${t.fundingPurpose} is null or length(${t.fundingPurpose}) between 1 and 600`,
    ),
  ],
);

/**
 * One stored evaluation per profile and opportunity. Re-evaluating overwrites
 * the row rather than appending, so a profile cannot accumulate duplicate
 * recommendation records; the audit log keeps the history.
 */
export const eligibilityEvaluations = pgTable(
  'eligibility_evaluations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => applicantProfiles.id, { onDelete: 'cascade' }),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    outcome: eligibilityOutcome('outcome').notNull(),
    /** Null when a mandatory requirement failed or nothing could be evaluated. */
    score: smallint('score'),
    mandatoryMet: smallint('mandatory_met').notNull().default(0),
    mandatoryFailed: smallint('mandatory_failed').notNull().default(0),
    mandatoryUnknown: smallint('mandatory_unknown').notNull().default(0),
    mandatoryReview: smallint('mandatory_review').notNull().default(0),
    preferredMet: smallint('preferred_met').notNull().default(0),
    preferredFailed: smallint('preferred_failed').notNull().default(0),
    /** Per-requirement verdicts, so an explanation can be re-read without recomputing. */
    verdicts: jsonb('verdicts')
      .$type<Record<string, unknown>[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    ruleVersion: text('rule_version').notNull(),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).notNull(),
    /** Set when AURIELA explained this evaluation; the answer lives in the conversation. */
    explanationConversationId: uuid('explanation_conversation_id').references(
      () => aurielaConversations.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('eligibility_evaluations_profile_opportunity_key').on(t.profileId, t.opportunityId),
    index('eligibility_evaluations_profile_outcome_idx').on(t.profileId, t.outcome),
    index('eligibility_evaluations_opportunity_idx').on(t.opportunityId),
    check(
      'eligibility_evaluations_score_range',
      sql`${t.score} is null or ${t.score} between 0 and 100`,
    ),
  ],
);

export type ApplicantProfile = typeof applicantProfiles.$inferSelect;
export type NewApplicantProfile = typeof applicantProfiles.$inferInsert;
export type EligibilityEvaluation = typeof eligibilityEvaluations.$inferSelect;
