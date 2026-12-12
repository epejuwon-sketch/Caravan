import { and, eq } from 'drizzle-orm';
import { integrationClients, integrationNonces, integrationTokens } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { recordAuditEvent } from '@/modules/audit/audit';
import { consumeRateLimit, type RateLimitRule } from '@/modules/identity/rate-limit';
import { checkCapabilityAccess, type Capability } from './capabilities';
import { getKillSwitch } from './clients';
import { integrationError, type IntegrationErrorCode } from './errors';
import { LIMITS, isValidNonce, parseRequestTimestamp, requestIdFrom } from './http';
import { hashesMatch, hashToken, parseTokenPrefix } from './tokens';

/** A request that has passed authentication, but not yet authorisation for a capability. */
export type IntegrationPrincipal = {
  clientId: string;
  clientSlug: string;
  clientName: string;
  tokenId: string;
  /** Intersection of the client's scopes and the token's scopes. */
  scopes: string[];
  organisationId: string | null;
  ownerUserId: string;
};

export type AuthOutcome =
  | { ok: true; principal: IntegrationPrincipal; capability: Capability; requestId: string }
  | { ok: false; response: Response; requestId: string; reason: string };

const GLOBAL_RULE: RateLimitRule = {
  name: 'integration.client.global',
  limit: 600,
  windowMs: 60_000,
};

function ruleForCapability(capability: Capability): RateLimitRule {
  return {
    name: `integration.capability.${capability.id}`,
    limit: capability.rateLimit.limit,
    windowMs: capability.rateLimit.windowMs,
  };
}

async function deny(
  db: AppDatabase,
  input: {
    requestId: string;
    code: IntegrationErrorCode;
    reason: string;
    capabilityId: string;
    clientId?: string | null;
    tokenId?: string | null;
    ipHash?: string | null;
    headers?: Record<string, string>;
  },
): Promise<AuthOutcome> {
  try {
    await recordAuditEvent(db, {
      actorType: 'integration',
      actorIntegrationId: input.clientId ?? null,
      action: 'integration.request.denied',
      entityType: 'integration_request',
      entityId: null,
      metadata: {
        capability: input.capabilityId,
        reason: input.reason,
        requestId: input.requestId,
        tokenId: input.tokenId ?? null,
        outcome: 'denied',
      },
      ipHash: input.ipHash ?? null,
    });
  } catch {
    // A failed audit write must not turn a refusal into a 500 or an allow.
  }
  return {
    ok: false,
    response: integrationError(input.code, input.requestId, input.headers ?? {}),
    requestId: input.requestId,
    reason: input.reason,
  };
}

/**
 * Authenticates a machine request. Every check is server-side; nothing in the
 * request body or headers is trusted as proof of identity or permission.
 *
 * Order matters: containment first, then identity, then capability, then cost.
 */
export async function authenticateIntegrationRequest(
  db: AppDatabase,
  input: {
    request: Request;
    capabilityId: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<AuthOutcome> {
  const now = input.now ?? new Date();
  const requestId = requestIdFrom(input.request.headers);
  const headers = input.request.headers;

  const killSwitch = await getKillSwitch(db);
  if (killSwitch.engaged) {
    return deny(db, {
      requestId,
      code: 'integration_suspended',
      reason: 'kill_switch_engaged',
      capabilityId: input.capabilityId,
      ipHash: input.ipHash,
      headers: { 'Retry-After': '300' },
    });
  }

  const authorization = headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) {
    return deny(db, {
      requestId,
      code: 'unauthorized',
      reason: 'missing_bearer_token',
      capabilityId: input.capabilityId,
      ipHash: input.ipHash,
    });
  }

  const presented = (match[1] ?? '').trim();
  const prefix = parseTokenPrefix(presented);
  if (!prefix) {
    return deny(db, {
      requestId,
      code: 'unauthorized',
      reason: 'malformed_token',
      capabilityId: input.capabilityId,
      ipHash: input.ipHash,
    });
  }

  const [row] = await db
    .select({
      tokenId: integrationTokens.id,
      tokenHash: integrationTokens.tokenHash,
      tokenScopes: integrationTokens.scopes,
      expiresAt: integrationTokens.expiresAt,
      revokedAt: integrationTokens.revokedAt,
      clientId: integrationClients.id,
      clientSlug: integrationClients.slug,
      clientName: integrationClients.name,
      clientStatus: integrationClients.status,
      clientScopes: integrationClients.scopes,
      organisationId: integrationClients.organisationId,
      ownerUserId: integrationClients.ownerUserId,
    })
    .from(integrationTokens)
    .innerJoin(integrationClients, eq(integrationClients.id, integrationTokens.clientId))
    .where(eq(integrationTokens.tokenPrefix, prefix))
    .limit(1);

  if (!row || !hashesMatch(hashToken(presented), row.tokenHash)) {
    return deny(db, {
      requestId,
      code: 'unauthorized',
      reason: row ? 'token_hash_mismatch' : 'unknown_token',
      capabilityId: input.capabilityId,
      clientId: row?.clientId ?? null,
      ipHash: input.ipHash,
    });
  }

  if (row.revokedAt) {
    return deny(db, {
      requestId,
      code: 'token_revoked',
      reason: 'token_revoked',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  if (row.expiresAt.getTime() <= now.getTime()) {
    return deny(db, {
      requestId,
      code: 'token_expired',
      reason: 'token_expired',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  if (row.clientStatus === 'revoked') {
    return deny(db, {
      requestId,
      code: 'principal_revoked',
      reason: 'principal_revoked',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  if (row.clientStatus === 'suspended') {
    return deny(db, {
      requestId,
      code: 'principal_suspended',
      reason: 'principal_suspended',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  const timestampHeader = headers.get('x-caravan-timestamp');
  if (timestampHeader && timestampHeader.length > LIMITS.maxHeaderValueLength) {
    return deny(db, {
      requestId,
      code: 'stale_request',
      reason: 'timestamp_too_long',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }
  if (!parseRequestTimestamp(timestampHeader, now).ok) {
    return deny(db, {
      requestId,
      code: 'stale_request',
      reason: 'timestamp_missing_or_outside_skew',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  const nonce = headers.get('x-caravan-nonce');
  if (!isValidNonce(nonce)) {
    return deny(db, {
      requestId,
      code: 'stale_request',
      reason: 'nonce_missing_or_malformed',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  // A token may narrow its principal's scopes; it can never widen them.
  const scopes = row.tokenScopes.filter((scope) => row.clientScopes.includes(scope));

  const access = checkCapabilityAccess({ capabilityId: input.capabilityId, scopes });
  if (!access.allowed) {
    const code: IntegrationErrorCode =
      access.reason === 'unknown_capability'
        ? 'unknown_capability'
        : access.reason === 'capability_disabled'
          ? 'capability_disabled'
          : 'insufficient_scope';
    return deny(db, {
      requestId,
      code,
      reason: access.reason,
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  const globalLimit = await consumeRateLimit(db, GLOBAL_RULE, row.clientId, { now });
  if (!globalLimit.allowed) {
    return deny(db, {
      requestId,
      code: 'rate_limited',
      reason: 'global_rate_limit',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
      headers: { 'Retry-After': String(globalLimit.retryAfterSeconds) },
    });
  }

  const capabilityLimit = await consumeRateLimit(
    db,
    ruleForCapability(access.capability),
    row.clientId,
    {
      now,
    },
  );
  if (!capabilityLimit.allowed) {
    return deny(db, {
      requestId,
      code: 'rate_limited',
      reason: 'capability_rate_limit',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
      headers: { 'Retry-After': String(capabilityLimit.retryAfterSeconds) },
    });
  }

  // Replay guard: the nonce is single-use for the lifetime of the skew window.
  const nonceExpiresAt = new Date(now.getTime() + LIMITS.timestampSkewMs * 2);
  const inserted = await db
    .insert(integrationNonces)
    .values({ clientId: row.clientId, nonce, seenAt: now, expiresAt: nonceExpiresAt })
    .onConflictDoNothing()
    .returning({ id: integrationNonces.id });

  if (inserted.length === 0) {
    return deny(db, {
      requestId,
      code: 'replayed_request',
      reason: 'nonce_replayed',
      capabilityId: input.capabilityId,
      clientId: row.clientId,
      tokenId: row.tokenId,
      ipHash: input.ipHash,
    });
  }

  await db
    .update(integrationTokens)
    .set({ lastUsedAt: now })
    .where(eq(integrationTokens.id, row.tokenId));
  await db
    .update(integrationClients)
    .set({ lastSeenAt: now })
    .where(eq(integrationClients.id, row.clientId));

  return {
    ok: true,
    requestId,
    capability: access.capability,
    principal: {
      clientId: row.clientId,
      clientSlug: row.clientSlug,
      clientName: row.clientName,
      tokenId: row.tokenId,
      scopes,
      organisationId: row.organisationId,
      ownerUserId: row.ownerUserId,
    },
  };
}

/** Records the outcome of an authenticated request and marks the link verified on success. */
export async function recordRequestOutcome(
  db: AppDatabase,
  input: {
    principal: IntegrationPrincipal;
    requestId: string;
    capabilityId: string;
    status: number;
    entityType?: string;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<void> {
  const now = input.now ?? new Date();
  const success = input.status >= 200 && input.status < 300;

  await recordAuditEvent(db, {
    actorType: 'integration',
    actorIntegrationId: input.principal.clientId,
    action: success ? 'integration.request.allowed' : 'integration.request.failed',
    entityType: input.entityType ?? 'integration_request',
    entityId: input.entityId ?? null,
    metadata: {
      capability: input.capabilityId,
      requestId: input.requestId,
      status: input.status,
      tokenId: input.principal.tokenId,
      ...(input.metadata ?? {}),
    },
    ipHash: input.ipHash ?? null,
  });

  if (success) {
    await db
      .update(integrationClients)
      .set({ lastSuccessfulRequestAt: now })
      .where(eq(integrationClients.id, input.principal.clientId));
  }
}

/** True when the principal is still permitted to use a scope (re-checked after suspension). */
export async function principalStillActive(db: AppDatabase, clientId: string): Promise<boolean> {
  const [row] = await db
    .select({ status: integrationClients.status })
    .from(integrationClients)
    .where(and(eq(integrationClients.id, clientId)))
    .limit(1);
  return row?.status === 'active';
}
