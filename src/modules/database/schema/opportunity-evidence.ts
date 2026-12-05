import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import {
  evidenceClaim,
  evidenceSourceType,
  evidenceStatus,
  sourceCheckOutcome,
  sourceReliability,
} from "./enums";
import { discoveryRuns } from "./discovery";
import { opportunities } from "./opportunities";
import { users } from "./users";

/**
 * Source evidence.
 *
 * An opportunity may cite several sources. Evidence is only usable when a named
 * human reviewer has accepted it, and the acceptance timestamp is recorded.
 * `opportunity_source_checks` keeps the re-check history so a source that has
 * drifted or gone unreachable can be detected without overwriting the original
 * acceptance.
 */

export const opportunitySources = pgTable(
  "opportunity_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    sourceUrl: text("source_url").notNull(),
    /** Stable form of the URL when the publisher exposes one. */
    canonicalUrl: text("canonical_url"),
    /** Which call on that page this record came from, when it is one of several. */
    sectionKey: varchar("section_key", { length: 120 }).notNull().default(""),
    sectionLabel: varchar("section_label", { length: 300 }),
    sourceTitle: varchar("source_title", { length: 300 }).notNull(),
    sourceType: evidenceSourceType("source_type").notNull(),
    publisherName: varchar("publisher_name", { length: 200 }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    reliability: sourceReliability("reliability").notNull().default("unknown"),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    /** Last successful retrieval. Never moved by a failed attempt. */
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).notNull(),
    lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    status: evidenceStatus("status").notNull().default("pending"),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewerNote: text("reviewer_note"),
    contentSha256: char("content_sha256", { length: 64 }),
    /** The discovery execution that first produced this evidence, when there was one. */
    discoveryRunId: uuid("discovery_run_id").references(() => discoveryRuns.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    connectorId: varchar("connector_id", { length: 80 }),
    lastModifiedAt: timestamp("last_modified_at", { withTimezone: true }),
    /** Short permitted excerpt. Full page copies are never stored. */
    excerpt: text("excerpt"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("opportunity_sources_opportunity_url_unique_idx").on(
      table.opportunityId,
      table.sourceUrl,
    ),
    index("opportunity_sources_opportunity_status_idx").on(
      table.opportunityId,
      table.status,
    ),
    index("opportunity_sources_last_checked_idx").on(table.lastCheckedAt),
    uniqueIndex("opportunity_sources_opportunity_canonical_unique_idx")
      .on(table.opportunityId, table.canonicalUrl)
      .where(sql`${table.canonicalUrl} is not null`),
    check(
      "opportunity_sources_url_scheme",
      sql`${table.sourceUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "opportunity_sources_canonical_scheme",
      sql`${table.canonicalUrl} is null or ${table.canonicalUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "opportunity_sources_title_not_blank",
      sql`length(btrim(${table.sourceTitle})) > 0`,
    ),
    check(
      "opportunity_sources_checked_after_retrieval",
      sql`${table.lastCheckedAt} >= ${table.retrievedAt}`,
    ),
    check(
      "opportunity_sources_attempt_after_retrieval",
      sql`${table.lastAttemptedAt} is null or ${table.lastAttemptedAt} >= ${table.retrievedAt}`,
    ),
    check(
      "opportunity_sources_success_matches_checked",
      sql`${table.lastSuccessAt} is null or ${table.lastSuccessAt} = ${table.lastCheckedAt}`,
    ),
    check(
      "opportunity_sources_hash_format",
      sql`${table.contentSha256} is null or ${table.contentSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "opportunity_sources_acceptance_requires_reviewer",
      sql`${table.status} <> 'accepted' or (${table.reviewerUserId} is not null and ${table.reviewedAt} is not null)`,
    ),
  ],
);

export const opportunitySourceChecks = pgTable(
  "opportunity_source_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => opportunitySources.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    outcome: sourceCheckOutcome("outcome").notNull(),
    httpStatus: smallint("http_status"),
    contentSha256: char("content_sha256", { length: 64 }),
    note: text("note"),
    /** The reviewer who performed the check, when a human did it. */
    checkedByUserId: uuid("checked_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("opportunity_source_checks_source_idx").on(table.sourceId, table.checkedAt),
    check(
      "opportunity_source_checks_http_status_range",
      sql`${table.httpStatus} is null or ${table.httpStatus} between 100 and 599`,
    ),
    check(
      "opportunity_source_checks_hash_format",
      sql`${table.contentSha256} is null or ${table.contentSha256} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/**
 * Claim-level evidence. Each row ties one specific assertion ("the deadline is
 * 31 March", "eligible in Nigeria") to the source that states it, so a listing
 * cannot cite a URL that says something different.
 *
 * Content columns are immutable; a corrected claim is a new row. Review status
 * may change once, and acceptance requires a named reviewer.
 */
export const opportunityEvidence = pgTable(
  "opportunity_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => opportunitySources.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    claim: evidenceClaim("claim").notNull(),
    valueText: text("value_text"),
    /** The exact sentence(s) that support this claim, never a paraphrase. */
    excerpt: text("excerpt"),
    /** Character offsets of `excerpt` inside the retrieved document text. */
    excerptStart: integer("excerpt_start"),
    excerptEnd: integer("excerpt_end"),
    sourceLocation: text("source_location"),
    /** How the value was obtained, e.g. "deterministic_regex". Never "ai". */
    extractionMethod: varchar("extraction_method", { length: 40 }),
    /** Connector and version that produced the document, for reproducibility. */
    connectorId: varchar("connector_id", { length: 80 }),
    connectorVersion: varchar("connector_version", { length: 20 }),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    status: evidenceStatus("status").notNull().default("pending"),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewerNote: text("reviewer_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("opportunity_evidence_opportunity_claim_idx").on(
      table.opportunityId,
      table.claim,
    ),
    index("opportunity_evidence_source_idx").on(table.sourceId),
    check(
      "opportunity_evidence_has_content",
      sql`${table.excerpt} is not null or ${table.valueText} is not null`,
    ),
    check(
      "opportunity_evidence_acceptance_requires_reviewer",
      sql`${table.status} <> 'accepted' or (${table.reviewerUserId} is not null and ${table.reviewedAt} is not null)`,
    ),
    check(
      "opportunity_evidence_location_not_blank",
      sql`${table.sourceLocation} is null or length(btrim(${table.sourceLocation})) > 0`,
    ),
    check(
      "opportunity_evidence_excerpt_offsets",
      sql`(${table.excerptStart} is null and ${table.excerptEnd} is null)
        or (${table.excerptStart} >= 0 and ${table.excerptEnd} > ${table.excerptStart})`,
    ),
  ],
);

export type OpportunityEvidence = typeof opportunityEvidence.$inferSelect;
export type NewOpportunityEvidence = typeof opportunityEvidence.$inferInsert;

export type OpportunitySource = typeof opportunitySources.$inferSelect;
export type NewOpportunitySource = typeof opportunitySources.$inferInsert;
export type OpportunitySourceCheck = typeof opportunitySourceChecks.$inferSelect;
