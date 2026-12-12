import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lt } from 'drizzle-orm';
import {
  integrationClients,
  integrationIdempotency,
  integrationNonces,
  integrationTokens,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { authorizePlatform } from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import { isIntegrationScope } from './capabilities';

/**
 * Tokens are shown once, at issue time. The database stores only a SHA-256 hash,
 * so a dump of this table cannot be replayed as a credential.
 *
 * Format: `cvn_<12-char prefix>_<43-char secret>`. The prefix is the lookup key;
 * the secret is compared in constant time against the stored hash.
 */
const TOKEN_PREFIX = 'cvn';
const PREFIX_BYTES = 6; // 12 hex characters, safe inside the separator scheme
const SECRET_BYTES = 32; // 43 base64url characters
const MAX_TOKEN_LIFETIME_DAYS = 365;
const DEFAULT_TOKEN_LIFETIME_DAYS = 90;

export const TOKEN_LIMITS = {
  maxTokenLifetimeDays: MAX_TOKEN_LIFETIME_DAYS,
  defaultTokenLifetimeDays: DEFAULT_TOKEN_LIFETIME_DAYS,
} as const;

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export type GeneratedToken = { token: string; prefix: string; hash: string };

export function generateToken(): GeneratedToken {
  const prefix = randomBytes(PREFIX_BYTES).toString('hex');
  const secret = randomBytes(SECRET_BYTES).toString('base64url');
  const token = `${TOKEN_PREFIX}_${prefix}_${secret}`;
  return { token, prefix, hash: hashToken(token) };
}

/**
 * Extracts the lookup prefix from a presented token, or null when malformed.
 * The prefix alphabet excludes `_`, so the secret may contain any base64url
 * character without making the split ambiguous.
 */
export function parseTokenPrefix(token: string): string | null {
  const match = /^cvn_([A-Za-z0-9-]{8,16})_([A-Za-z0-9_-]{20,64})$/.exec(token.trim());
  return match ? (match[1] ?? null) : null;
}

export function hashesMatch(presentedHash: string, storedHash: string): boolean {
  const a = Buffer.from(presentedHash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export type TokenIssueFailure =
  | { ok: false; code: 'forbidden' }
  | { ok: false; code: 'invalid_scope'; scope: string }
  | { ok: false; code: 'scope_widening'; scope: string }
  | { ok: false; code: 'invalid_lifetime' }
  | { ok: false; code: 'not_found' }
  | { ok: false; code: 'client_inactive' };

export type TokenIssueResult =
  { ok: true; tokenId: string; token: string; prefix: string; expiresAt: Date } | TokenIssueFailure;

export type IssueTokenInput = {
  actor: Actor;
  clientId: string;
  name: string;
  /** Token scopes must be a subset of the client's scopes. */
  scopes?: readonly string[];
  lifetimeDays?: number;
  rotatedFromTokenId?: string | null;
  now?: Date;
};

export async function issueIntegrationToken(
  db: AppDatabase,
  input: IssueTokenInput,
): Promise<TokenIssueResult> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const now = input.now ?? new Date();
  const lifetimeDays = input.lifetimeDays ?? DEFAULT_TOKEN_LIFETIME_DAYS;
  if (
    !Number.isInteger(lifetimeDays) ||
    lifetimeDays < 1 ||
    lifetimeDays > MAX_TOKEN_LIFETIME_DAYS
  ) {
    return { ok: false, code: 'invalid_lifetime' };
  }

  const [client] = await db
    .select({
      id: integrationClients.id,
      status: integrationClients.status,
      scopes: integrationClients.scopes,
    })
    .from(integrationClients)
    .where(eq(integrationClients.id, input.clientId))
    .limit(1);

  if (!client) return { ok: false, code: 'not_found' };
  if (client.status !== 'active') return { ok: false, code: 'client_inactive' };

  const requested = input.scopes ?? client.scopes;
  for (const scope of requested) {
    if (!isIntegrationScope(scope)) return { ok: false, code: 'invalid_scope', scope };
    if (!client.scopes.includes(scope)) return { ok: false, code: 'scope_widening', scope };
  }

  const generated = generateToken();
  const expiresAt = new Date(now.getTime() + lifetimeDays * 24 * 60 * 60 * 1000);

  const [row] = await db
    .insert(integrationTokens)
    .values({
      clientId: input.clientId,
      name: input.name.trim().slice(0, 120) || 'Integration token',
      tokenPrefix: generated.prefix,
      tokenHash: generated.hash,
      scopes: [...requested],
      expiresAt,
      rotatedFromTokenId: input.rotatedFromTokenId ?? null,
      createdByUserId: input.actor.userId,
      createdAt: now,
    })
    .returning({ id: integrationTokens.id });

  if (!row) return { ok: false, code: 'not_found' };

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: input.rotatedFromTokenId ? 'integration.token.rotated' : 'integration.token.issued',
    entityType: 'integration_token',
    entityId: row.id,
    metadata: {
      clientId: input.clientId,
      scopes: [...requested],
      expiresAt: expiresAt.toISOString(),
      prefix: generated.prefix,
    },
  });

  return { ok: true, tokenId: row.id, token: generated.token, prefix: generated.prefix, expiresAt };
}

export async function revokeIntegrationToken(
  db: AppDatabase,
  input: { actor: Actor; tokenId: string; reason?: string; now?: Date },
): Promise<{ ok: true } | { ok: false; code: 'forbidden' | 'not_found' | 'already_revoked' }> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const now = input.now ?? new Date();
  const [existing] = await db
    .select({
      id: integrationTokens.id,
      clientId: integrationTokens.clientId,
      revokedAt: integrationTokens.revokedAt,
    })
    .from(integrationTokens)
    .where(eq(integrationTokens.id, input.tokenId))
    .limit(1);

  if (!existing) return { ok: false, code: 'not_found' };
  if (existing.revokedAt) return { ok: false, code: 'already_revoked' };

  await db
    .update(integrationTokens)
    .set({ revokedAt: now, revokedReason: (input.reason ?? '').trim().slice(0, 500) || null })
    .where(and(eq(integrationTokens.id, input.tokenId), isNull(integrationTokens.revokedAt)));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.token.revoked',
    entityType: 'integration_token',
    entityId: input.tokenId,
    metadata: { clientId: existing.clientId, reason: input.reason ?? null },
  });

  return { ok: true };
}

/** Revokes every live token of a principal. Called on revoke, suspend and rotation cleanup. */
export async function revokeAllTokensForClient(
  db: AppDatabase,
  input: { actor: Actor; clientId: string; reason: string; now?: Date },
): Promise<number> {
  const now = input.now ?? new Date();
  const revoked = await db
    .update(integrationTokens)
    .set({ revokedAt: now, revokedReason: input.reason.slice(0, 500) })
    .where(and(eq(integrationTokens.clientId, input.clientId), isNull(integrationTokens.revokedAt)))
    .returning({ id: integrationTokens.id });

  for (const token of revoked) {
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'integration.token.revoked',
      entityType: 'integration_token',
      entityId: token.id,
      metadata: { clientId: input.clientId, reason: input.reason },
    });
  }

  return revoked.length;
}

/** Removes expired replay nonces and idempotency keys. Bounded, safe to run often. */
export async function pruneExpiredIntegrationRecords(
  db: AppDatabase,
  now = new Date(),
): Promise<void> {
  await db.delete(integrationNonces).where(lt(integrationNonces.expiresAt, now));
  await db.delete(integrationIdempotency).where(lt(integrationIdempotency.expiresAt, now));
}

export function isTokenUsable(
  token: { revokedAt: Date | null; expiresAt: Date },
  now: Date,
): boolean {
  return token.revokedAt === null && token.expiresAt.getTime() > now.getTime();
}
