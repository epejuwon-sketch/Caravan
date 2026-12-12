import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import { organisationMemberRole } from './enums';

/**
 * Server-managed authentication state.
 *
 * Only SHA-256 hashes of opaque tokens are stored. A leaked database dump does
 * not yield a usable session, verification link or reset link.
 */

export const sessionRevokeReason = [
  'sign_out',
  'sign_out_all',
  'password_change',
  'password_reset',
  'account_deactivated',
  'account_suspended',
  'admin_revoked',
] as const;

export type SessionRevokeReason = (typeof sessionRevokeReason)[number];

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    /** Sliding idle expiry, renewed as the session is used. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Hard cap that sliding renewal can never extend past. */
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId, t.expiresAt),
    index('sessions_expires_idx').on(t.expiresAt),
    check(
      'sessions_expiry_after_creation',
      sql`${t.expiresAt} > ${t.createdAt} and ${t.absoluteExpiresAt} >= ${t.expiresAt}`,
    ),
  ],
);

export const emailVerificationTokens = pgTable(
  'email_verification_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Address the link was issued for; verification of a changed address must re-issue. */
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('email_verification_tokens_token_hash_key').on(t.tokenHash),
    index('email_verification_tokens_user_idx').on(t.userId, t.expiresAt),
    check('email_verification_tokens_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    requestedIpHash: text('requested_ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('password_reset_tokens_token_hash_key').on(t.tokenHash),
    index('password_reset_tokens_user_idx').on(t.userId, t.expiresAt),
    check('password_reset_tokens_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

export const invitationStatus = ['pending', 'accepted', 'declined', 'revoked', 'expired'] as const;

export type InvitationStatus = (typeof invitationStatus)[number];

export const organisationInvitations = pgTable(
  'organisation_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: organisationMemberRole('role').notNull().default('member'),
    tokenHash: text('token_hash').notNull(),
    status: text('status').notNull().default('pending'),
    invitedByUserId: uuid('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('organisation_invitations_token_hash_key').on(t.tokenHash),
    // One live invitation per address per organisation; history is retained.
    uniqueIndex('organisation_invitations_pending_key')
      .on(t.organisationId, sql`lower(${t.email})`)
      .where(sql`${t.status} = 'pending'`),
    index('organisation_invitations_email_idx').on(sql`lower(${t.email})`),
    index('organisation_invitations_org_idx').on(t.organisationId, t.status),
    check(
      'organisation_invitations_status_valid',
      sql`${t.status} in ('pending','accepted','declined','revoked','expired')`,
    ),
    check(
      'organisation_invitations_email_format',
      sql`${t.email} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'`,
    ),
    check('organisation_invitations_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

/**
 * Fixed-window counters shared by every application instance. Increments happen
 * in one atomic statement so concurrent requests cannot exceed the limit.
 */
export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    key: text('key').primaryKey(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('rate_limit_buckets_expires_idx').on(t.expiresAt),
    check('rate_limit_buckets_count_non_negative', sql`${t.count} >= 0`),
  ],
);

/**
 * Development and test sink for outbound email. Rows contain the message body,
 * which can include a one-time link, so this table must never receive rows in a
 * real deployment: the outbox provider requires ALLOW_EMAIL_OUTBOX=true.
 */
export const devEmailOutbox = pgTable(
  'dev_email_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientEmail: text('recipient_email').notNull(),
    subject: text('subject').notNull(),
    bodyText: text('body_text').notNull(),
    kind: text('kind').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('dev_email_outbox_created_idx').on(t.createdAt)],
);
