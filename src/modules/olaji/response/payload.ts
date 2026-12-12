import { createHash } from 'node:crypto';
import { and, count, eq, isNull } from 'drizzle-orm';
import { integrationClients, integrationTokens, sessions, users } from '@/server/db/schema';
import type { SecurityResponseAction, SecurityResponseTargetType } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { ResponseActionDefinition } from './catalogue';

/**
 * Payload integrity.
 *
 * The payload is the exact thing an approver agreed to: which action, which
 * record, which observed state, and whose access it belongs to. It is hashed
 * with a stable key order so the same facts always produce the same digest, and
 * an approval records the digest it was given. Execution recomputes the digest
 * from stored columns; if it differs from the proposal's or any approver's, the
 * action does not run.
 */
export type ResponsePayload = {
  action: SecurityResponseAction;
  targetType: SecurityResponseTargetType;
  targetId: string;
  subjectUserId: string | null;
  /** Observed target state, with dates as ISO strings. */
  expectedState: Record<string, string | number | boolean | null>;
};

function stableValue(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableValue(item)}`).join(',')}}`;
}

export function canonicalPayload(payload: ResponsePayload): string {
  return stableValue({
    action: payload.action,
    targetType: payload.targetType,
    targetId: payload.targetId,
    subjectUserId: payload.subjectUserId,
    expectedState: payload.expectedState,
  });
}

export function computePayloadHash(payload: ResponsePayload): string {
  return createHash('sha256').update(canonicalPayload(payload), 'utf8').digest('hex');
}

/** True when the stored digest still describes the stored facts. */
export function payloadHashMatches(stored: {
  action: SecurityResponseAction;
  targetType: SecurityResponseTargetType;
  targetId: string;
  subjectUserId: string | null;
  expectedState: unknown;
  payloadHash: string;
}): boolean {
  const expected = computePayloadHash({
    action: stored.action,
    targetType: stored.targetType,
    targetId: stored.targetId,
    subjectUserId: stored.subjectUserId,
    expectedState: normaliseState(stored.expectedState),
  });
  return expected === stored.payloadHash;
}

/** Short, non-reversible comparison value for screens. */
export function shortHash(hash: string): string {
  return hash.slice(0, 12);
}

export function normaliseState(state: unknown): Record<string, string | number | boolean | null> {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(state as Record<string, unknown>)) {
    if (value === null) result[key] = null;
    else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

/* --------------------------------------------------------------- observation */

export type ObservedTarget = {
  ok: true;
  /** Readable snapshot for the approval screen. Never contains a secret. */
  label: string;
  subjectUserId: string | null;
  subjectOrganisationId: string | null;
  subjectPlatformRole: string | null;
  state: Record<string, string | number | boolean | null>;
};

export type ObservationFailure = { ok: false; message: string };

/**
 * Reads the live target row and returns the facts the payload binds. Only the
 * columns needed to decide safety are read: no token hashes, no IP addresses,
 * no user agents, nothing that would be sensitive on a screen.
 */
export async function observeTarget(
  db: AppDatabase,
  definition: Pick<ResponseActionDefinition, 'targetType'>,
  targetId: string,
): Promise<ObservedTarget | ObservationFailure> {
  switch (definition.targetType) {
    case 'session': {
      const [row] = await db
        .select({
          id: sessions.id,
          userId: sessions.userId,
          revokedAt: sessions.revokedAt,
          expiresAt: sessions.expiresAt,
          createdAt: sessions.createdAt,
        })
        .from(sessions)
        .where(eq(sessions.id, targetId))
        .limit(1);

      if (!row) return { ok: false, message: 'That session does not exist.' };

      const subject = await loadSubject(db, row.userId);
      return {
        ok: true,
        label: `Session opened ${row.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        subjectUserId: row.userId,
        subjectOrganisationId: null,
        subjectPlatformRole: subject?.platformRole ?? null,
        state: {
          revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
          expiresAt: row.expiresAt.toISOString(),
        },
      };
    }

    case 'user_sessions': {
      const [row] = await db
        .select({
          id: users.id,
          email: users.email,
          platformRole: users.platformRole,
          status: users.status,
        })
        .from(users)
        .where(eq(users.id, targetId))
        .limit(1);

      if (!row) return { ok: false, message: 'That account does not exist.' };

      const [active] = await db
        .select({ total: count() })
        .from(sessions)
        .where(and(eq(sessions.userId, row.id), isNull(sessions.revokedAt)));

      return {
        ok: true,
        label: `All sessions of ${row.email}`,
        subjectUserId: row.id,
        subjectOrganisationId: null,
        subjectPlatformRole: row.platformRole,
        state: { activeSessions: Number(active?.total ?? 0), accountStatus: row.status },
      };
    }

    case 'integration_token': {
      const [row] = await db
        .select({
          id: integrationTokens.id,
          clientId: integrationTokens.clientId,
          name: integrationTokens.name,
          prefix: integrationTokens.tokenPrefix,
          revokedAt: integrationTokens.revokedAt,
          expiresAt: integrationTokens.expiresAt,
        })
        .from(integrationTokens)
        .where(eq(integrationTokens.id, targetId))
        .limit(1);

      if (!row) return { ok: false, message: 'That integration token does not exist.' };

      const client = await loadClient(db, row.clientId);
      return {
        ok: true,
        label: `Token “${row.name}” (${row.prefix}…) of ${client?.slug ?? 'an integration'}`,
        subjectUserId: client?.ownerUserId ?? null,
        subjectOrganisationId: client?.organisationId ?? null,
        subjectPlatformRole: null,
        state: {
          revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
          expiresAt: row.expiresAt.toISOString(),
        },
      };
    }

    case 'integration_principal': {
      const row = await loadClient(db, targetId);
      if (!row) return { ok: false, message: 'That integration principal does not exist.' };
      return {
        ok: true,
        label: `Integration principal “${row.slug}”`,
        subjectUserId: row.ownerUserId,
        subjectOrganisationId: row.organisationId,
        subjectPlatformRole: null,
        state: {
          status: row.status,
          suspendedAt: row.suspendedAt ? row.suspendedAt.toISOString() : null,
        },
      };
    }

    default:
      return { ok: false, message: 'That action has no supported target.' };
  }
}

async function loadSubject(
  db: AppDatabase,
  userId: string,
): Promise<{ platformRole: string } | null> {
  const [row] = await db
    .select({ platformRole: users.platformRole })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

async function loadClient(db: AppDatabase, clientId: string) {
  const [row] = await db
    .select({
      id: integrationClients.id,
      slug: integrationClients.slug,
      status: integrationClients.status,
      ownerUserId: integrationClients.ownerUserId,
      organisationId: integrationClients.organisationId,
      suspendedAt: integrationClients.suspendedAt,
    })
    .from(integrationClients)
    .where(eq(integrationClients.id, clientId))
    .limit(1);
  return row ?? null;
}

/**
 * States are compared as canonical strings, so a date that arrives as a Date
 * and one that arrives as an ISO string are the same fact.
 */
export function sameState(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  return canonicalState(left) === canonicalState(right);
}

function canonicalState(state: Record<string, unknown>): string {
  const normalised: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(state)) {
    if (value instanceof Date) normalised[key] = value.toISOString();
    else if (value === null) normalised[key] = null;
    else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      normalised[key] = value;
    }
  }
  return stableValue(normalised);
}

/** Description of what differs, for the failure note. Values are not echoed. */
export function describeStateDifference(
  expected: Record<string, unknown>,
  observed: Record<string, unknown>,
): string {
  const keys = new Set([...Object.keys(expected), ...Object.keys(observed)]);
  const changed = [...keys].filter((key) => {
    const a = expected[key];
    const b = observed[key];
    return canonicalState({ v: a }) !== canonicalState({ v: b });
  });
  return changed.length > 0 ? changed.sort().join(', ') : 'none';
}
