import { sql } from "drizzle-orm";
import {
  char,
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

import { authTokenPurpose } from "./enums";
import { users } from "./users";

/**
 * Authentication state.
 *
 * Identity lives in `users`; these tables hold secrets that must never be
 * selected by domain queries. Password hashes, session rows and single-use
 * tokens are kept separate so a profile read can never accidentally return a
 * credential.
 */

export const authCredentials = pgTable(
  "auth_credentials",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    passwordHash: text("password_hash").notNull(),
    passwordAlgorithm: varchar("password_algorithm", { length: 32 })
      .notNull()
      .default("argon2id"),
    passwordUpdatedAt: timestamp("password_updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "auth_credentials_algorithm_supported",
      sql`${table.passwordAlgorithm} in ('argon2id')`,
    ),
    check("auth_credentials_hash_is_argon2", sql`${table.passwordHash} like '$argon2%'`),
    check(
      "auth_credentials_failed_attempts_non_negative",
      sql`${table.failedAttempts} >= 0`,
    ),
  ],
);

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    userAgent: varchar("user_agent", { length: 255 }),
    ipHash: char("ip_hash", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: varchar("revoked_reason", { length: 64 }),
    /** Set when the second factor was satisfied for this session. */
    mfaVerifiedAt: timestamp("mfa_verified_at", { withTimezone: true }),
  },
  (table) => [
    index("auth_sessions_user_idx").on(table.userId, table.revokedAt),
    index("auth_sessions_expiry_idx").on(table.expiresAt),
    check(
      "auth_sessions_expiry_after_creation",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      "auth_sessions_revoked_at_requires_reason",
      sql`(${table.revokedAt} is null and ${table.revokedReason} is null) or (${table.revokedAt} is not null and ${table.revokedReason} is not null)`,
    ),
  ],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
    purpose: authTokenPurpose("purpose").notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull(),
    requestIpHash: char("request_ip_hash", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("auth_tokens_hash_unique_idx").on(table.tokenHash),
    index("auth_tokens_user_purpose_idx").on(
      table.userId,
      table.purpose,
      table.consumedAt,
    ),
    check("auth_tokens_hash_is_sha256_hex", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "auth_tokens_expiry_after_creation",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
  ],
);
