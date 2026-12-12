import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import {
  integrationClientStatus,
  proposedActionStatus,
  type IntegrationClientStatus,
  type ProposedActionStatus,
} from './enums';

/**
 * The boundary between CARAVAN and an external automation such as A.E.
 *
 * An integration principal is a machine identity with an owner, a fixed set of
 * scopes and an optional single organisation. It never holds a user's session,
 * never inherits a role, and every write it requests is re-authorised against
 * its owner's *current* permissions at the moment of execution.
 */
export const integrationClients = pgTable(
  'integration_clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: integrationClientStatus('status').notNull().default('active'),
    /**
     * The staff member who owns this principal. Writes are executed with this
     * user's live permissions, so removing their role removes the integration's
     * ability without touching the integration record.
     */
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** When set, every organisation-scoped capability is limited to this one. */
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'restrict',
    }),
    /** Granted scopes. A token may narrow this set but can never widen it. */
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    lastSuccessfulRequestAt: timestamp('last_successful_request_at', { withTimezone: true }),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspendedByUserId: uuid('suspended_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    suspendedReason: text('suspended_reason'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedByUserId: uuid('revoked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    revocationReason: text('revocation_reason'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('integration_clients_slug_key').on(t.slug),
    index('integration_clients_status_idx').on(t.status),
    check(
      'integration_clients_revoked_has_time',
      sql`${t.status} <> 'revoked' or ${t.revokedAt} is not null`,
    ),
    check(
      'integration_clients_suspended_has_time',
      sql`${t.status} <> 'suspended' or ${t.suspendedAt} is not null`,
    ),
  ],
);

/**
 * A bearer token. Only the SHA-256 hash is stored, so a database read cannot
 * produce a working credential. `tokenPrefix` exists so a token can be looked up
 * without comparing every hash.
 */
export const integrationTokens = pgTable(
  'integration_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => integrationClients.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    rotatedFromTokenId: uuid('rotated_from_token_id').references(
      (): AnyPgColumn => integrationTokens.id,
      { onDelete: 'set null' },
    ),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('integration_tokens_prefix_key').on(t.tokenPrefix),
    uniqueIndex('integration_tokens_hash_key').on(t.tokenHash),
    index('integration_tokens_client_idx').on(t.clientId, t.createdAt),
    check('integration_tokens_expiry_after_creation', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

/**
 * One row per platform. The kill switch is a containment control, not a
 * configuration option: while engaged, every integration request is refused
 * before authentication touches the database's business tables.
 */
export const integrationControls = pgTable(
  'integration_controls',
  {
    id: text('id').primaryKey().default('platform'),
    killSwitchEngaged: boolean('kill_switch_engaged').notNull().default(false),
    engagedAt: timestamp('engaged_at', { withTimezone: true }),
    engagedByUserId: uuid('engaged_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reason: text('reason'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('integration_controls_singleton', sql`${t.id} = 'platform'`),
    check(
      'integration_controls_engaged_has_time',
      sql`not ${t.killSwitchEngaged} or ${t.engagedAt} is not null`,
    ),
  ],
);

/** Replay guard. A nonce is single-use per principal until it expires. */
export const integrationNonces = pgTable(
  'integration_nonces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => integrationClients.id, { onDelete: 'cascade' }),
    nonce: text('nonce').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('integration_nonces_client_nonce_key').on(t.clientId, t.nonce),
    index('integration_nonces_expiry_idx').on(t.expiresAt),
  ],
);

/** Idempotent retry support for writes. One stored outcome per key. */
export const integrationIdempotency = pgTable(
  'integration_idempotency',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => integrationClients.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    capability: text('capability').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('integration_idempotency_client_key_key').on(t.clientId, t.key),
    index('integration_idempotency_expiry_idx').on(t.expiresAt),
  ],
);

/**
 * A sensitive change an integration wants CARAVAN to make, held until a human
 * decides. The approval is bound to `payloadHash`: if the stored payload and the
 * hash disagree at decision time, the action fails instead of executing.
 */
export const integrationProposedActions = pgTable(
  'integration_proposed_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => integrationClients.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    capability: text('capability').notNull(),
    targetType: text('target_type').notNull(),
    /** Null for a proposal that creates a new record rather than changing one. */
    targetId: uuid('target_id'),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    payloadHash: text('payload_hash').notNull(),
    justification: text('justification').notNull(),
    status: proposedActionStatus('status').notNull().default('pending'),
    requestId: text('request_id'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    decidedByUserId: uuid('decided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    executionSummary: text('execution_summary'),
    failureReason: text('failure_reason'),
  },
  (t) => [
    uniqueIndex('integration_proposed_actions_idempotency_key').on(t.clientId, t.idempotencyKey),
    index('integration_proposed_actions_status_idx').on(t.status, t.requestedAt),
    index('integration_proposed_actions_target_idx').on(t.targetType, t.targetId),
    check('integration_proposed_actions_hash_length', sql`length(${t.payloadHash}) = 64`),
    check(
      'integration_proposed_actions_target_matches_capability',
      sql`(${t.capability} = 'opportunity.draft.create' and ${t.targetId} is null and ${t.targetType} = 'none')
        or (${t.capability} <> 'opportunity.draft.create' and ${t.targetId} is not null)`,
    ),
    check(
      'integration_proposed_actions_decided_has_actor',
      sql`${t.status} in ('pending', 'expired') or ${t.decidedAt} is not null`,
    ),
  ],
);

export type IntegrationClient = typeof integrationClients.$inferSelect;
export type IntegrationToken = typeof integrationTokens.$inferSelect;
export type IntegrationProposedAction = typeof integrationProposedActions.$inferSelect;
export type { IntegrationClientStatus, ProposedActionStatus };
