import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { opportunities } from "./opportunities";
import { users } from "./users";
import {
  sourceComplianceStatus,
  sourceHealth,
  sourceReliability,
  sourceReliabilityGrade,
  sourceReviewDecision,
} from "./enums";
import { countries } from "./geography";

/**
 * Automated discovery.
 *
 * Everything here is a record of what an automated process saw, when it saw it
 * and where. None of it is a verification: a discovery row can never mark an
 * opportunity verified or published, and it can never accept evidence. Those
 * remain human decisions recorded in `opportunity_sources` and the lifecycle
 * history.
 *
 * A candidate is immutable in its identity (`source_id`, `canonical_url`) and
 * mutable only in observation fields (`last_seen_at`, hashes, status). Changes
 * to observed content are written to `discovery_candidate_changes`, which is
 * append-only, so a later retrieval never rewrites what an earlier one saw.
 */

export const discoverySourceCategory = [
  "government_portal",
  "government_ministry",
  "development_finance",
  "international_development",
  "foundation",
  "university",
  "research_funder",
  "accelerator",
  "ngo_portal",
  "healthcare_funder",
  "corporate_csr",
  "application_portal",
  "directory",
] as const;

/**
 * Source lifecycle. `discovered` and `under_review` exist so a newly registered
 * source cannot be crawled before a person has reviewed it; `degraded` and
 * `blocked` describe operational trouble without implying the publisher is
 * untrustworthy.
 */
export const discoverySourceStatus = [
  "discovered",
  "under_review",
  "active",
  "paused",
  "degraded",
  "blocked",
  "failed",
  "retired",
] as const;

export const discoveryRetrievalMethod = [
  "rss",
  "atom",
  "json_feed",
  "html",
  "xml",
  "text",
] as const;

export const discoveryStrategy = ["feed_items", "listing_page", "single_page"] as const;

export const discoveryRunStatus = [
  "scheduled",
  "queued",
  "running",
  "normalizing",
  "succeeded",
  "partial",
  "partially_completed",
  "failed",
  "cancelled",
  "blocked",
  "retry_pending",
] as const;

export const discoveryRunTrigger = ["manual", "schedule", "admin"] as const;

export const discoveryCandidateStatus = [
  "new",
  "duplicate",
  "related",
  "ingested",
  "ignored",
  "error",
] as const;

export const discoveryExtractionMethod = [
  "rss",
  "atom",
  "json_feed",
  "html",
  "xml",
  "text",
  "curated_import",
] as const;

export const discoveryExtractionStatus = [
  "extracted",
  "partial",
  "failed",
  "unsupported",
] as const;

export const discoveryMatchMethod = [
  "canonical_url",
  "provider_and_title",
  "title_similarity",
  "application_url",
] as const;

export const discoveryMatchStatus = [
  "pending_review",
  "confirmed_duplicate",
  "not_a_duplicate",
  "related_programme",
  "unresolved",
] as const;

export const discoveryRunStage = [
  "retrieval",
  "parsing",
  "extraction",
  "deduplication",
  "ingestion",
  "scheduling",
  "internal",
] as const;

export const discoverySources = pgTable(
  "discovery_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 120 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    category: varchar("category", { length: 40 }).notNull(),
    baseUrl: text("base_url").notNull(),
    countryCode: varchar("country_code", { length: 2 }).references(() => countries.code, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    languages: text("languages")
      .array()
      .notNull()
      .default(sql`'{en}'::text[]`),
    retrievalMethod: varchar("retrieval_method", { length: 20 }).notNull(),
    strategy: varchar("strategy", { length: 20 }).notNull(),
    allowedDomains: text("allowed_domains").array().notNull(),
    pollingIntervalMinutes: integer("polling_interval_minutes").notNull().default(1440),
    reliability: sourceReliability("reliability").notNull().default("unknown"),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    description: text("description"),
    publisher: varchar("publisher", { length: 200 }),
    /** The page where the publisher lists its own opportunities, when it has one. */
    opportunitiesUrl: text("opportunities_url"),
    contactUrl: text("contact_url"),
    jurisdictions: text("jurisdictions")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reliabilityGrade: sourceReliabilityGrade("reliability_grade")
      .notNull()
      .default("unknown"),
    /** Why the grade was assigned. Never empty when the grade is not unknown. */
    reliabilityRationale: jsonb("reliability_rationale")
      .notNull()
      .default(sql`'[]'::jsonb`),
    reliabilityReviewedAt: timestamp("reliability_reviewed_at", { withTimezone: true }),
    health: sourceHealth("health").notNull().default("unknown"),
    failureCount: integer("failure_count").notNull().default(0),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    lastErrorClass: varchar("last_error_class", { length: 40 }),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    termsReviewStatus: sourceComplianceStatus("terms_review_status")
      .notNull()
      .default("not_reviewed"),
    robotsReviewStatus: sourceComplianceStatus("robots_review_status")
      .notNull()
      .default("not_reviewed"),
    attributionRequirements: text("attribution_requirements"),
    evidenceRetentionDays: integer("evidence_retention_days"),
    config: jsonb("config")
      .notNull()
      .default(sql`'{}'::jsonb`),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("discovery_sources_slug_unique_idx").on(table.slug),
    uniqueIndex("discovery_sources_base_url_unique_idx").on(table.baseUrl),
    index("discovery_sources_status_idx").on(table.status, table.lastSuccessAt),
    check("discovery_sources_slug_format", sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*$'`),
    check("discovery_sources_name_not_blank", sql`length(btrim(${table.name})) > 0`),
    check(
      "discovery_sources_https_base_url",
      sql`${table.baseUrl} ~ '^https://[^[:space:]]+$'`,
    ),
    check(
      "discovery_sources_category_valid",
      sql`${table.category} in ('government_portal','government_ministry','development_finance','international_development','foundation','university','research_funder','accelerator','ngo_portal','healthcare_funder','corporate_csr','application_portal','directory')`,
    ),
    check(
      "discovery_sources_retrieval_method_valid",
      sql`${table.retrievalMethod} in ('rss','atom','json_feed','html','xml','text')`,
    ),
    check(
      "discovery_sources_strategy_valid",
      sql`${table.strategy} in ('feed_items','listing_page','single_page')`,
    ),
    check(
      "discovery_sources_status_valid",
      sql`${table.status} in ('discovered','under_review','active','paused','degraded','blocked','failed','retired')`,
    ),
    check(
      "discovery_sources_allowed_domains_present",
      sql`cardinality(${table.allowedDomains}) between 1 and 20`,
    ),
    check(
      "discovery_sources_allowed_domains_format",
      sql`array_to_string(${table.allowedDomains}, ',') ~ '^[a-z0-9.-]+(,[a-z0-9.-]+)*$'`,
    ),
    check(
      "discovery_sources_counters_non_negative",
      sql`${table.failureCount} >= 0 and ${table.consecutiveFailures} >= 0`,
    ),
    check(
      "discovery_sources_retention_positive",
      sql`${table.evidenceRetentionDays} is null or ${table.evidenceRetentionDays} between 1 and 3650`,
    ),
    check(
      "discovery_sources_opportunities_url_https",
      sql`${table.opportunitiesUrl} is null or ${table.opportunitiesUrl} ~ '^https://[^[:space:]]+$'`,
    ),
    check(
      "discovery_sources_polling_interval_range",
      sql`${table.pollingIntervalMinutes} between 15 and 10080`,
    ),
    check(
      "discovery_sources_languages_present",
      sql`cardinality(${table.languages}) between 1 and 5`,
    ),
    check(
      "discovery_sources_config_is_object",
      sql`jsonb_typeof(${table.config}) = 'object'`,
    ),
  ],
);

export const discoveryRuns = pgTable(
  "discovery_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => discoverySources.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    trigger: varchar("trigger", { length: 20 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("queued"),
    connectorId: varchar("connector_id", { length: 80 }),
    connectorVersion: varchar("connector_version", { length: 20 }),
    durationMs: integer("duration_ms"),
    rejectedCount: integer("rejected_count").notNull().default(0),
    retryCount: integer("retry_count").notNull().default(0),
    errorClass: varchar("error_class", { length: 40 }),
    /** The internal purpose that started the run. Never a user identity. */
    initiatedBy: varchar("initiated_by", { length: 40 }).notNull(),
    requestId: varchar("request_id", { length: 64 }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    retrievedCount: integer("retrieved_count").notNull().default(0),
    extractedCount: integer("extracted_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    duplicateCount: integer("duplicate_count").notNull().default(0),
    draftCount: integer("draft_count").notNull().default(0),
    changedCount: integer("changed_count").notNull().default(0),
    errorSummary: text("error_summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // One live run per source: a second concurrent run cannot be queued.
    uniqueIndex("discovery_runs_one_live_per_source_idx")
      .on(table.sourceId)
      .where(sql`${table.status} in ('queued', 'running')`),
    index("discovery_runs_source_created_idx").on(table.sourceId, table.createdAt),
    index("discovery_runs_status_idx").on(table.status, table.createdAt),
    check(
      "discovery_runs_status_valid",
      sql`${table.status} in ('scheduled','queued','running','normalizing','succeeded','partial','partially_completed','failed','cancelled','blocked','retry_pending')`,
    ),
    check(
      "discovery_runs_trigger_valid",
      sql`${table.trigger} in ('manual','schedule','admin')`,
    ),
    check(
      "discovery_runs_initiated_by_valid",
      sql`${table.initiatedBy} in ('discovery','admin_console','background_job')`,
    ),
    check(
      "discovery_runs_counts_non_negative",
      sql`${table.retrievedCount} >= 0 and ${table.extractedCount} >= 0 and ${table.failedCount} >= 0 and ${table.duplicateCount} >= 0 and ${table.draftCount} >= 0 and ${table.changedCount} >= 0`,
    ),
    check(
      "discovery_runs_finished_after_start",
      sql`${table.finishedAt} is null or ${table.startedAt} is null or ${table.finishedAt} >= ${table.startedAt}`,
    ),
    check(
      "discovery_runs_terminal_have_finished_at",
      sql`${table.status} in ('queued','running') or ${table.finishedAt} is not null`,
    ),
  ],
);

/**
 * Source governance decisions.
 *
 * Activation is a reviewed act, so it is recorded here with the evidence the
 * reviewer looked at. The table is append-only: a later decision adds a row
 * rather than editing history.
 */
export const discoverySourceReviews = pgTable(
  "discovery_source_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => discoverySources.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    decision: sourceReviewDecision("decision").notNull(),
    reason: text("reason").notNull(),
    evidenceUrl: text("evidence_url"),
    evidenceNotes: text("evidence_notes"),
    previousStatus: varchar("previous_status", { length: 20 }).notNull(),
    resultingStatus: varchar("resulting_status", { length: 20 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("discovery_source_reviews_source_created_idx").on(
      table.sourceId,
      table.createdAt,
    ),
    check(
      "discovery_source_reviews_reason_length",
      sql`length(btrim(${table.reason})) >= 10`,
    ),
    check(
      "discovery_source_reviews_evidence_https",
      sql`${table.evidenceUrl} is null or ${table.evidenceUrl} ~ '^https://[^[:space:]]+$'`,
    ),
  ],
);

export const discoveryCandidates = pgTable(
  "discovery_candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => discoveryRuns.id, { onDelete: "restrict", onUpdate: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => discoverySources.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    originalUrl: text("original_url").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    /**
     * Which call on the page this candidate is. A publisher page can carry
     * several distinct calls; an empty key means the page is one record.
     */
    sectionKey: varchar("section_key", { length: 120 }).notNull().default(""),
    /** The publisher's own heading for that call, kept for evidence. */
    sectionLabel: varchar("section_label", { length: 300 }),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    httpStatus: integer("http_status"),
    contentSha256: varchar("content_sha256", { length: 64 }).notNull(),
    title: varchar("title", { length: 300 }),
    providerName: varchar("provider_name", { length: 200 }),
    /** Structured extraction: per-field value plus its status. */
    extracted: jsonb("extracted")
      .notNull()
      .default(sql`'{}'::jsonb`),
    extractionMethod: varchar("extraction_method", { length: 20 }).notNull(),
    extractionStatus: varchar("extraction_status", { length: 20 }).notNull(),
    evidenceExcerpt: text("evidence_excerpt"),
    status: varchar("status", { length: 20 }).notNull().default("new"),
    /** Set once ingestion has created the draft this candidate maps to. */
    opportunityId: uuid("opportunity_id").references(() => opportunities.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("discovery_candidates_source_url_unique_idx").on(
      table.sourceId,
      table.canonicalUrl,
      table.sectionKey,
    ),
    index("discovery_candidates_run_idx").on(table.runId, table.status),
    index("discovery_candidates_status_idx").on(table.status, table.lastSeenAt),
    index("discovery_candidates_opportunity_idx").on(table.opportunityId),
    check(
      "discovery_candidates_url_scheme",
      sql`${table.originalUrl} ~ '^https?://[^[:space:]]+$' and ${table.canonicalUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "discovery_candidates_hash_format",
      sql`${table.contentSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "discovery_candidates_status_valid",
      sql`${table.status} in ('new','duplicate','related','ingested','ignored','error')`,
    ),
    check(
      "discovery_candidates_extraction_method_valid",
      sql`${table.extractionMethod} in ('rss','atom','json_feed','html','xml','text','curated_import')`,
    ),
    check(
      "discovery_candidates_extraction_status_valid",
      sql`${table.extractionStatus} in ('extracted','partial','failed','unsupported')`,
    ),
    check(
      "discovery_candidates_http_status_range",
      sql`${table.httpStatus} is null or ${table.httpStatus} between 100 and 599`,
    ),
    check(
      "discovery_candidates_extracted_is_object",
      sql`jsonb_typeof(${table.extracted}) = 'object'`,
    ),
    check(
      "discovery_candidates_seen_order",
      sql`${table.lastSeenAt} >= ${table.firstSeenAt}`,
    ),
    check(
      "discovery_candidates_ingested_has_opportunity",
      sql`${table.status} <> 'ingested' or ${table.opportunityId} is not null`,
    ),
  ],
);

/**
 * A duplicate assessment. It records what the matcher compared and how sure it
 * was; it never merges, rewrites or hides either record.
 */
export const discoveryCandidateMatches = pgTable(
  "discovery_candidate_matches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => discoveryCandidates.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    matchedCandidateId: uuid("matched_candidate_id").references(
      () => discoveryCandidates.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    matchedOpportunityId: uuid("matched_opportunity_id").references(
      () => opportunities.id,
      {
        onDelete: "set null",
        onUpdate: "cascade",
      },
    ),
    method: varchar("method", { length: 30 }).notNull(),
    /** Integer similarity in basis points: 1000 = identical. No floating point. */
    scoreBasisPoints: integer("score_basis_points").notNull(),
    evidence: jsonb("evidence")
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: varchar("status", { length: 20 }).notNull().default("pending_review"),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
  },
  (table) => [
    uniqueIndex("discovery_candidate_matches_pair_unique_idx").on(
      table.candidateId,
      table.method,
      table.matchedOpportunityId,
      table.matchedCandidateId,
    ),
    index("discovery_candidate_matches_status_idx").on(table.status, table.detectedAt),
    check(
      "discovery_candidate_matches_target_present",
      sql`${table.matchedOpportunityId} is not null or ${table.matchedCandidateId} is not null`,
    ),
    check(
      "discovery_candidate_matches_not_self",
      sql`${table.matchedCandidateId} is null or ${table.matchedCandidateId} <> ${table.candidateId}`,
    ),
    check(
      "discovery_candidate_matches_method_valid",
      sql`${table.method} in ('canonical_url','provider_and_title','title_similarity','application_url')`,
    ),
    check(
      "discovery_candidate_matches_score_range",
      sql`${table.scoreBasisPoints} between 0 and 1000`,
    ),
    check(
      "discovery_candidate_matches_status_valid",
      sql`${table.status} in ('pending_review','confirmed_duplicate','not_a_duplicate','related_programme','unresolved')`,
    ),
    check(
      "discovery_candidate_matches_evidence_is_object",
      sql`jsonb_typeof(${table.evidence}) = 'object'`,
    ),
  ],
);

/**
 * An immutable observation that a candidate's source content changed between
 * two retrievals. Previous values are preserved verbatim so a reviewer can see
 * exactly what moved, and a human-approved record is never altered by it.
 */
export const discoveryCandidateChanges = pgTable(
  "discovery_candidate_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => discoveryCandidates.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    runId: uuid("run_id")
      .notNull()
      .references(() => discoveryRuns.id, { onDelete: "restrict", onUpdate: "cascade" }),
    previousSha256: varchar("previous_sha256", { length: 64 }).notNull(),
    currentSha256: varchar("current_sha256", { length: 64 }).notNull(),
    changedFields: text("changed_fields").array().notNull(),
    previousValues: jsonb("previous_values")
      .notNull()
      .default(sql`'{}'::jsonb`),
    currentValues: jsonb("current_values")
      .notNull()
      .default(sql`'{}'::jsonb`),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("discovery_candidate_changes_candidate_idx").on(
      table.candidateId,
      table.detectedAt,
    ),
    check(
      "discovery_candidate_changes_hash_format",
      sql`${table.previousSha256} ~ '^[0-9a-f]{64}$' and ${table.currentSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "discovery_candidate_changes_real_change",
      sql`${table.previousSha256} <> ${table.currentSha256} or cardinality(${table.changedFields}) > 0`,
    ),
    check(
      "discovery_candidate_changes_fields_present",
      sql`cardinality(${table.changedFields}) between 1 and 50`,
    ),
  ],
);

/** Per-run failure detail, so a partial run explains itself. */
export const discoveryRunErrors = pgTable(
  "discovery_run_errors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => discoveryRuns.id, { onDelete: "cascade", onUpdate: "cascade" }),
    stage: varchar("stage", { length: 20 }).notNull(),
    code: varchar("code", { length: 60 }).notNull(),
    message: text("message").notNull(),
    url: text("url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("discovery_run_errors_run_idx").on(table.runId, table.createdAt),
    check(
      "discovery_run_errors_stage_valid",
      sql`${table.stage} in ('retrieval','parsing','extraction','deduplication','ingestion','scheduling','internal')`,
    ),
    check(
      "discovery_run_errors_message_not_blank",
      sql`length(btrim(${table.message})) > 0`,
    ),
  ],
);

export type DiscoverySource = typeof discoverySources.$inferSelect;
export type NewDiscoverySource = typeof discoverySources.$inferInsert;
export type DiscoveryRun = typeof discoveryRuns.$inferSelect;
export type NewDiscoveryRun = typeof discoveryRuns.$inferInsert;
export type DiscoveryCandidate = typeof discoveryCandidates.$inferSelect;
export type NewDiscoveryCandidate = typeof discoveryCandidates.$inferInsert;
export type DiscoveryCandidateMatch = typeof discoveryCandidateMatches.$inferSelect;
export type DiscoveryCandidateChange = typeof discoveryCandidateChanges.$inferSelect;
export type DiscoveryRunError = typeof discoveryRunErrors.$inferSelect;
