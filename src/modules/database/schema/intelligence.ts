import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { discoverySources } from "./discovery";

/**
 * Intelligence provider telemetry.
 *
 * Every model call is recorded here: which model answered, how long it took,
 * how many tokens it used and, when it failed, a coarse error category. The
 * API key is never stored, and prompts are not stored either — only the
 * evidence-checked claims a reviewer may accept.
 */

export const aiInvocations = pgTable(
  "ai_invocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: varchar("provider", { length: 32 }).notNull().default("gemini"),
    model: varchar("model", { length: 120 }).notNull(),
    purpose: varchar("purpose", { length: 64 }).notNull(),
    status: varchar("status", { length: 24 }).notNull(),
    errorCategory: varchar("error_category", { length: 32 }),
    latencyMs: integer("latency_ms"),
    promptChars: integer("prompt_chars"),
    outputChars: integer("output_chars"),
    sourceId: uuid("source_id").references(() => discoverySources.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    documentUrl: text("document_url"),
    requestId: varchar("request_id", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "ai_invocations_status_allowed",
      sql`${table.status} in ('succeeded', 'failed', 'skipped')`,
    ),
    index("ai_invocations_created_idx").on(table.createdAt),
    index("ai_invocations_source_idx").on(table.sourceId),
  ],
);

export const aiSuggestions = pgTable(
  "ai_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invocationId: uuid("invocation_id")
      .notNull()
      .references(() => aiInvocations.id, { onDelete: "cascade", onUpdate: "cascade" }),
    sourceId: uuid("source_id").references(() => discoverySources.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    documentUrl: text("document_url").notNull(),
    field: varchar("field", { length: 64 }).notNull(),
    value: text("value"),
    evidenceQuote: text("evidence_quote"),
    /** True only when the quote was found verbatim in the retrieved document. */
    evidenceVerified: boolean("evidence_verified").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_suggestions_invocation_idx").on(table.invocationId),
    index("ai_suggestions_source_idx").on(table.sourceId),
  ],
);

export type AiInvocation = typeof aiInvocations.$inferSelect;
export type AiSuggestion = typeof aiSuggestions.$inferSelect;
