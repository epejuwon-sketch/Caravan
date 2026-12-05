import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { users } from "./users";

/**
 * Security infrastructure.
 *
 * Secrets never leave this module in plaintext: TOTP secrets are stored as
 * AES-256-GCM ciphertext, recovery codes as argon2 hashes, and rate-limit
 * counters hold no identity beyond a hashed bucket key.
 */

export const userMfa = pgTable(
  "user_mfa",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretIv: varchar("secret_iv", { length: 32 }).notNull(),
    secretTag: varchar("secret_tag", { length: 32 }).notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    /** Highest TOTP step accepted, so a code cannot be replayed in its window. */
    lastTotpStep: integer("last_totp_step").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "user_mfa_ciphertext_not_empty",
      sql`length(${table.secretCiphertext}) > 0 and length(${table.secretIv}) > 0 and length(${table.secretTag}) > 0`,
    ),
    check("user_mfa_last_totp_step_non_negative", sql`${table.lastTotpStep} >= 0`),
  ],
);

export const mfaRecoveryCodes = pgTable(
  "mfa_recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("mfa_recovery_codes_user_idx").on(table.userId, table.usedAt),
    check("mfa_recovery_codes_hash_is_argon2", sql`${table.codeHash} like '$argon2%'`),
  ],
);

/**
 * Shared rate-limit counters. One row per bucket; the increment is a single
 * atomic upsert so multiple application instances cannot exceed a limit.
 */
export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    bucketKey: varchar("bucket_key", { length: 200 }).primaryKey(),
    count: integer("count").notNull().default(0),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("rate_limit_counters_reset_idx").on(table.resetAt),
    check("rate_limit_counters_count_non_negative", sql`${table.count} >= 0`),
  ],
);

export const retentionRuns = pgTable(
  "retention_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mode: varchar("mode", { length: 16 }).notNull(),
    status: varchar("status", { length: 16 }).notNull(),
    categories: text("categories").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    detail: text("detail"),
  },
  (table) => [
    check("retention_runs_mode_supported", sql`${table.mode} in ('dry_run', 'apply')`),
    check(
      "retention_runs_status_supported",
      sql`${table.status} in ('running', 'succeeded', 'partial', 'failed')`,
    ),
  ],
);
