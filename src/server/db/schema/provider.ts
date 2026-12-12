import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { fundingProviders, opportunities } from './funding';
import { organisations, users } from './identity';
import { applications } from './workspace';
import {
  partnerGrantScope,
  providerDecision,
  providerMessageKind,
  providerMessageVisibility,
  providerVerificationAction,
  providerVerificationStatus,
} from './enums';

/**
 * A funding provider that has claimed its CARAVAN presence.
 *
 * `fundingProviders` is the public catalogue record an opportunity points at;
 * this row is the *account* that lets an organisation manage programmes under
 * that provider. Verification lives here because it is a property of the
 * organisation's claim, not of any one opportunity.
 */
export const providerAccounts = pgTable(
  'provider_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => fundingProviders.id, { onDelete: 'restrict' }),
    status: providerVerificationStatus('status').notNull().default('unverified'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the current claim was last submitted for platform review. */
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** The organisation's own reference to the evidence it supplied. */
    evidenceReference: text('evidence_reference'),
    /** Platform-only note explaining the latest decision. Never applicant-facing. */
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('provider_accounts_organisation_key').on(t.organisationId),
    uniqueIndex('provider_accounts_provider_key').on(t.providerId),
    index('provider_accounts_status_idx').on(t.status),
    check(
      'provider_accounts_evidence_length',
      sql`${t.evidenceReference} is null or length(${t.evidenceReference}) <= 2000`,
    ),
    check(
      'provider_accounts_review_note_length',
      sql`${t.reviewNote} is null or length(${t.reviewNote}) <= 2000`,
    ),
    check(
      'provider_accounts_verified_has_actor',
      sql`${t.status}::text <> 'verified' or (${t.verifiedAt} is not null and ${t.verifiedByUserId} is not null)`,
    ),
  ],
);

/** Append-only history of every verification claim and platform decision. */
export const providerVerificationEvents = pgTable(
  'provider_verification_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    providerAccountId: uuid('provider_account_id')
      .notNull()
      .references(() => providerAccounts.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: providerVerificationAction('action').notNull(),
    statusFrom: providerVerificationStatus('status_from'),
    statusTo: providerVerificationStatus('status_to').notNull(),
    note: text('note'),
    evidenceReference: text('evidence_reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('provider_verification_events_account_idx').on(t.providerAccountId, t.createdAt),
    check(
      'provider_verification_events_note_length',
      sql`${t.note} is null or length(${t.note}) <= 2000`,
    ),
  ],
);

/**
 * A provider's own decision about an application. Deliberately separate from
 * `applications.status` (the applicant's record), from CARAVAN's internal
 * organisation review and from any eligibility evaluation. `releasedAt` is what
 * makes a decision visible to the applicant; nothing is visible before that.
 */
export const providerDecisions = pgTable(
  'provider_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'restrict' }),
    providerAccountId: uuid('provider_account_id')
      .notNull()
      .references(() => providerAccounts.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    decidedByUserId: uuid('decided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    decision: providerDecision('decision').notNull(),
    explanation: text('explanation'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('provider_decisions_application_idx').on(t.applicationId, t.createdAt),
    check(
      'provider_decisions_explanation_length',
      sql`${t.explanation} is null or length(${t.explanation}) <= 4000`,
    ),
  ],
);

/**
 * Provider-to-applicant conversation. `internal` rows are provider-only notes
 * and must never be returned to an applicant; the service filters by visibility
 * before the data reaches a component.
 */
export const providerMessages = pgTable(
  'provider_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    providerAccountId: uuid('provider_account_id')
      .notNull()
      .references(() => providerAccounts.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: providerMessageKind('kind').notNull().default('message'),
    visibility: providerMessageVisibility('visibility').notNull().default('shared'),
    body: text('body').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => providerMessages.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('provider_messages_application_idx').on(t.applicationId, t.createdAt),
    check('provider_messages_body_length', sql`length(${t.body}) between 1 and 4000`),
    check(
      'provider_messages_request_is_shared',
      sql`${t.kind}::text <> 'info_request' or ${t.visibility}::text = 'shared'`,
    ),
    check(
      'provider_messages_response_has_parent',
      sql`${t.kind}::text <> 'response' or ${t.parentId} is not null`,
    ),
  ],
);

/** Which provider member is reviewing which application, and their progress. */
export const providerReviewers = pgTable(
  'provider_reviewers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    providerAccountId: uuid('provider_account_id')
      .notNull()
      .references(() => providerAccounts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    note: text('note'),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [
    index('provider_reviewers_application_idx').on(t.applicationId, t.removedAt),
    uniqueIndex('provider_reviewers_active_key')
      .on(t.applicationId, t.userId)
      .where(sql`${t.removedAt} is null`),
    check('provider_reviewers_note_length', sql`${t.note} is null or length(${t.note}) <= 2000`),
  ],
);

/**
 * An explicit share from one organisation to another. A partner sees exactly the
 * opportunity or application named here, nothing else.
 */
export const partnerAccessGrants = pgTable(
  'partner_access_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    grantorOrganisationId: uuid('grantor_organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    granteeOrganisationId: uuid('grantee_organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    scope: partnerGrantScope('scope').notNull(),
    opportunityId: uuid('opportunity_id').references(() => opportunities.id, {
      onDelete: 'cascade',
    }),
    applicationId: uuid('application_id').references(() => applications.id, {
      onDelete: 'cascade',
    }),
    grantedByUserId: uuid('granted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    note: text('note'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('partner_access_grants_grantee_idx').on(t.granteeOrganisationId, t.scope),
    index('partner_access_grants_grantor_idx').on(t.grantorOrganisationId),
    check(
      'partner_access_grants_target_matches_scope',
      sql`(${t.scope}::text = 'opportunity' and ${t.opportunityId} is not null and ${t.applicationId} is null)
          or (${t.scope}::text = 'application' and ${t.applicationId} is not null and ${t.opportunityId} is null)`,
    ),
    check(
      'partner_access_grants_distinct_parties',
      sql`${t.grantorOrganisationId} <> ${t.granteeOrganisationId}`,
    ),
    check('partner_access_grants_note_length', sql`${t.note} is null or length(${t.note}) <= 2000`),
  ],
);
