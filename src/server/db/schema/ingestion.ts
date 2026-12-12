import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './identity';
import { fundingProviders, opportunities, opportunitySources } from './funding';
import {
  dataConfidence,
  duplicateMatchStrength,
  fundingType,
  ingestionCandidateStatus,
  ingestionJobStatus,
  ingestionJobTrigger,
  retrievalOutcome,
} from './enums';

/**
 * One bounded retrieval-and-extraction run against one source. Jobs are the
 * unit of retry, cancellation and audit; a job never publishes anything.
 */
export const ingestionJobs = pgTable(
  'ingestion_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => opportunitySources.id, { onDelete: 'cascade' }),
    status: ingestionJobStatus('status').notNull().default('queued'),
    trigger: ingestionJobTrigger('trigger').notNull().default('manual'),
    attempt: integer('attempt').notNull().default(1),
    maxAttempts: integer('max_attempts').notNull().default(3),
    requestedByUserId: uuid('requested_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    recordsFound: integer('records_found').notNull().default(0),
    recordsCreated: integer('records_created').notNull().default(0),
    recordsDuplicate: integer('records_duplicate').notNull().default(0),
    recordsSkipped: integer('records_skipped').notNull().default(0),
    /** Redacted failure reason, safe to show to staff. */
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ingestion_jobs_source_idx').on(t.sourceId, t.createdAt),
    index('ingestion_jobs_status_idx').on(t.status, t.createdAt),
    // One live job per source: a second run cannot start while one is queued or running.
    uniqueIndex('ingestion_jobs_active_source_key')
      .on(t.sourceId)
      .where(sql`status in ('queued', 'running')`),
    check('ingestion_jobs_attempt_range', sql`${t.attempt} between 1 and ${t.maxAttempts}`),
    check('ingestion_jobs_max_attempts_range', sql`${t.maxAttempts} between 1 and 10`),
    check('ingestion_jobs_error_length', sql`${t.error} is null or length(${t.error}) <= 500`),
    check(
      'ingestion_jobs_counts_non_negative',
      sql`${t.recordsFound} >= 0 and ${t.recordsCreated} >= 0 and ${t.recordsDuplicate} >= 0 and ${t.recordsSkipped} >= 0`,
    ),
  ],
);

/**
 * A record extracted from a source, waiting for a human. It is deliberately a
 * separate table from `opportunities`: nothing here can reach the public
 * catalogue until a reviewer promotes it into a draft.
 */
export const ingestionCandidates = pgTable(
  'ingestion_candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobId: uuid('job_id').references(() => ingestionJobs.id, { onDelete: 'set null' }),
    sourceId: uuid('source_id').references(() => opportunitySources.id, { onDelete: 'set null' }),
    providerId: uuid('provider_id').references(() => fundingProviders.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    /** The exact page or record the extraction came from. */
    sourceUrl: text('source_url').notNull(),
    externalId: text('external_id'),
    providerName: text('provider_name'),
    fundingTypeGuess: fundingType('funding_type_guess'),
    currencyCode: char('currency_code', { length: 3 }),
    amountText: text('amount_text'),
    deadlineText: text('deadline_text'),
    /** Everything extracted, kept verbatim so reviewers see the raw claim. */
    extracted: jsonb('extracted')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    missingFields: text('missing_fields')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    confidence: dataConfidence('confidence').notNull().default('unknown'),
    fingerprint: text('fingerprint').notNull(),
    duplicateOfOpportunityId: uuid('duplicate_of_opportunity_id').references(
      () => opportunities.id,
      { onDelete: 'set null' },
    ),
    duplicateOfCandidateId: uuid('duplicate_of_candidate_id'),
    duplicateStrength: duplicateMatchStrength('duplicate_strength'),
    status: ingestionCandidateStatus('status').notNull().default('pending_review'),
    promotedOpportunityId: uuid('promoted_opportunity_id').references(() => opportunities.id, {
      onDelete: 'set null',
    }),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNotes: text('review_notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ingestion_candidates_status_idx').on(t.status, t.createdAt),
    index('ingestion_candidates_source_idx').on(t.sourceId, t.createdAt),
    index('ingestion_candidates_fingerprint_idx').on(t.fingerprint),
    // Re-running a source must not flood the queue with the same lead.
    uniqueIndex('ingestion_candidates_pending_fingerprint_key')
      .on(t.sourceId, t.fingerprint)
      .where(sql`status = 'pending_review'`),
    check('ingestion_candidates_source_url_scheme', sql`${t.sourceUrl} ~* '^https?://'`),
    check('ingestion_candidates_title_length', sql`length(${t.title}) between 3 and 300`),
    check(
      'ingestion_candidates_promoted_requires_opportunity',
      sql`${t.status}::text <> 'promoted' or ${t.promotedOpportunityId} is not null`,
    ),
    check(
      'ingestion_candidates_duplicate_requires_match',
      sql`${t.status}::text <> 'duplicate' or ${t.duplicateOfOpportunityId} is not null or ${t.duplicateOfCandidateId} is not null`,
    ),
  ],
);

/** Append-only history of every retrieval attempt, successful or not. */
export const sourceRetrievals = pgTable(
  'source_retrievals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => opportunitySources.id, { onDelete: 'cascade' }),
    jobId: uuid('job_id').references(() => ingestionJobs.id, { onDelete: 'set null' }),
    outcome: retrievalOutcome('outcome').notNull(),
    httpStatus: integer('http_status'),
    contentType: text('content_type'),
    bytes: integer('bytes'),
    durationMs: integer('duration_ms'),
    recordsFound: integer('records_found').notNull().default(0),
    /** Redacted reason. Never stores response bodies or headers. */
    error: text('error'),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('source_retrievals_source_idx').on(t.sourceId, t.attemptedAt),
    check('source_retrievals_error_length', sql`${t.error} is null or length(${t.error}) <= 500`),
    check(
      'source_retrievals_counts_non_negative',
      sql`${t.bytes} is null or (${t.bytes} >= 0 and ${t.durationMs} >= 0 and ${t.recordsFound} >= 0)`,
    ),
  ],
);
