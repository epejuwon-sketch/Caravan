import { sql } from "drizzle-orm";
import {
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
} from "drizzle-orm/pg-core";

import { evidenceSourceType, evidenceStatus, sourceCheckOutcome } from "./enums";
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
    sourceTitle: varchar("source_title", { length: 300 }).notNull(),
    sourceType: evidenceSourceType("source_type").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).notNull(),
    status: evidenceStatus("status").notNull().default("pending"),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewerNote: text("reviewer_note"),
    contentSha256: char("content_sha256", { length: 64 }),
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
    check(
      "opportunity_sources_url_scheme",
      sql`${table.sourceUrl} ~ '^https?://[^[:space:]]+$'`,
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

export type OpportunitySource = typeof opportunitySources.$inferSelect;
export type NewOpportunitySource = typeof opportunitySources.$inferInsert;
export type OpportunitySourceCheck = typeof opportunitySourceChecks.$inferSelect;
