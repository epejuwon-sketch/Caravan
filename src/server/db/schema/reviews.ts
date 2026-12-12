import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import { applications } from './workspace';
import {
  reviewAssessmentVerdict,
  reviewCommentKind,
  reviewCommentVisibility,
  reviewRecommendation,
  reviewState,
} from './enums';

/**
 * Internal review of one organisation application.
 *
 * This is the organisation's own quality gate before it sends an application
 * anywhere. It is deliberately separate from `applications.status`, which is the
 * applicant's record of what happened outside CARAVAN, and a recommendation here
 * never writes to it.
 */
export const reviewCriteria = pgTable(
  'review_criteria',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    isRequired: boolean('is_required').notNull().default(true),
    /** Relative importance, 1–5. A criterion without a weight is still assessed. */
    weight: integer('weight').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('review_criteria_organisation_idx').on(t.organisationId, t.sortOrder),
    uniqueIndex('review_criteria_organisation_title_key')
      .on(t.organisationId, sql`lower(${t.title})`)
      .where(sql`${t.archivedAt} is null`),
    check('review_criteria_weight_range', sql`${t.weight} between 1 and 5`),
    check('review_criteria_title_length', sql`length(${t.title}) between 1 and 160`),
    check(
      'review_criteria_description_length',
      sql`${t.description} is null or length(${t.description}) <= 600`,
    ),
  ],
);

/** The review case for one application. One application has at most one. */
export const applicationReviews = pgTable(
  'application_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    state: reviewState('state').notNull().default('assigned'),
    /** Set only when the review is completed; the UI labels it an internal recommendation. */
    recommendation: reviewRecommendation('recommendation'),
    summary: text('summary'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedByUserId: uuid('completed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('application_reviews_application_key').on(t.applicationId),
    index('application_reviews_organisation_idx').on(t.organisationId, t.state),
    check(
      'application_reviews_completed_fields',
      sql`${t.state}::text <> 'completed' or (${t.completedAt} is not null and ${t.recommendation} is not null)`,
    ),
    check(
      'application_reviews_open_has_no_outcome',
      sql`${t.state}::text = 'completed' or (${t.recommendation} is null and ${t.completedAt} is null)`,
    ),
    check(
      'application_reviews_summary_length',
      sql`${t.summary} is null or length(${t.summary}) <= 4000`,
    ),
  ],
);

/**
 * One reviewer on one review. Removal is soft (`removed_at`) so the history of who
 * reviewed what survives a reassignment.
 */
export const applicationReviewers = pgTable(
  'application_reviewers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => applicationReviews.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** The reviewer's own overall note on this application. */
    note: text('note'),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [
    index('application_reviewers_review_idx').on(t.reviewId),
    index('application_reviewers_user_idx').on(t.userId, t.removedAt),
    uniqueIndex('application_reviewers_active_key')
      .on(t.reviewId, t.userId)
      .where(sql`${t.removedAt} is null`),
    check('application_reviewers_note_length', sql`${t.note} is null or length(${t.note}) <= 2000`),
  ],
);

/** One reviewer's verdict on one criterion. Kept per reviewer, never merged. */
export const applicationReviewAssessments = pgTable(
  'application_review_assessments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => applicationReviews.id, { onDelete: 'cascade' }),
    reviewerUserId: uuid('reviewer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    criterionId: uuid('criterion_id')
      .notNull()
      .references(() => reviewCriteria.id, { onDelete: 'cascade' }),
    verdict: reviewAssessmentVerdict('verdict').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('application_review_assessments_key').on(
      t.reviewId,
      t.reviewerUserId,
      t.criterionId,
    ),
    index('application_review_assessments_review_idx').on(t.reviewId),
    check(
      'application_review_assessments_note_length',
      sql`${t.note} is null or length(${t.note}) <= 2000`,
    ),
  ],
);

/**
 * Review notes and the one shared channel: an information request from the
 * organisation and the applicant's answer to it. `internal` rows must never be
 * rendered to an applicant.
 */
export const applicationReviewComments = pgTable(
  'application_review_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => applicationReviews.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: reviewCommentKind('kind').notNull().default('note'),
    visibility: reviewCommentVisibility('visibility').notNull().default('internal'),
    body: text('body').notNull(),
    /** Set on an applicant response: the information request it answers. */
    parentId: uuid('parent_id').references((): AnyPgColumn => applicationReviewComments.id, {
      onDelete: 'set null',
    }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('application_review_comments_review_idx').on(t.reviewId, t.createdAt),
    check(
      'application_review_comments_request_is_shared',
      sql`${t.kind}::text <> 'info_request' or ${t.visibility}::text = 'shared'`,
    ),
    check(
      'application_review_comments_response_has_parent',
      sql`${t.kind}::text <> 'response' or ${t.parentId} is not null`,
    ),
    check('application_review_comments_body_length', sql`length(${t.body}) between 1 and 4000`),
  ],
);

export type ReviewCriterion = typeof reviewCriteria.$inferSelect;
export type ApplicationReview = typeof applicationReviews.$inferSelect;
export type ApplicationReviewer = typeof applicationReviewers.$inferSelect;
export type ApplicationReviewAssessment = typeof applicationReviewAssessments.$inferSelect;
export type ApplicationReviewComment = typeof applicationReviewComments.$inferSelect;
