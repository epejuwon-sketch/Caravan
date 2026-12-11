import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  integrationClients,
  integrationControls,
  integrationProposedActions,
  integrationTokens,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { authorizePlatform } from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import { INTEGRATION_SCOPES, capabilitiesForScopes } from './capabilities';
import { revokeAllTokensForClient } from './tokens';

/** The single row that carries platform-wide integration state. */
export const KILL_SWITCH_ID = 'platform';

export type ClientMutationFailure =
  | { ok: false; code: 'forbidden' }
  | { ok: false; code: 'not_found' }
  | { ok: false; code: 'validation'; fieldErrors: Record<string, string[]> }
  | { ok: false; code: 'conflict'; message: string };

export const integrationClientSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and hyphens.'),
    name: z.string().trim().min(3).max(120),
    description: z.string().trim().max(1_000).optional(),
    ownerUserId: z.uuid(),
    organisationId: z.uuid().optional(),
    scopes: z.array(z.enum(INTEGRATION_SCOPES)).max(INTEGRATION_SCOPES.length),
  })
  .strict();

export type IntegrationClientInput = z.infer<typeof integrationClientSchema>;

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'form';
    (result[key] ??= []).push(issue.message);
  }
  return result;
}

export async function createIntegrationClient(
  db: AppDatabase,
  input: { actor: Actor; values: unknown; now?: Date },
): Promise<{ ok: true; id: string; slug: string } | ClientMutationFailure> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const parsed = integrationClientSchema.safeParse(input.values);
  if (!parsed.success) {
    return { ok: false, code: 'validation', fieldErrors: fieldErrors(parsed.error) };
  }

  const values = parsed.data;
  const now = input.now ?? new Date();

  const [owner] = await db
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.id, values.ownerUserId))
    .limit(1);
  if (!owner || owner.status !== 'active') {
    return {
      ok: false,
      code: 'validation',
      fieldErrors: { ownerUserId: ['Choose an active user as the integration owner.'] },
    };
  }

  if (values.organisationId) {
    const [organisation] = await db
      .select({ id: organisations.id })
      .from(organisations)
      .where(eq(organisations.id, values.organisationId))
      .limit(1);
    if (!organisation) {
      return {
        ok: false,
        code: 'validation',
        fieldErrors: { organisationId: ['That organisation does not exist.'] },
      };
    }
  }

  const [existing] = await db
    .select({ id: integrationClients.id })
    .from(integrationClients)
    .where(eq(integrationClients.slug, values.slug))
    .limit(1);
  if (existing) {
    return {
      ok: false,
      code: 'validation',
      fieldErrors: { slug: ['That slug is already in use.'] },
    };
  }

  const [row] = await db
    .insert(integrationClients)
    .values({
      slug: values.slug,
      name: values.name,
      description: values.description ?? null,
      ownerUserId: values.ownerUserId,
      organisationId: values.organisationId ?? null,
      scopes: [...values.scopes],
      createdByUserId: input.actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: integrationClients.id, slug: integrationClients.slug });

  if (!row) return { ok: false, code: 'conflict', message: 'The principal could not be created.' };

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.client.created',
    entityType: 'integration_client',
    entityId: row.id,
    metadata: {
      slug: row.slug,
      ownerUserId: values.ownerUserId,
      organisationId: values.organisationId ?? null,
      scopes: [...values.scopes],
    },
  });

  return { ok: true, id: row.id, slug: row.slug };
}

export async function listIntegrationClients(db: AppDatabase, actor: Actor) {
  try {
    authorizePlatform(actor, 'platform.integrations.manage');
  } catch {
    return [];
  }

  return db
    .select({
      id: integrationClients.id,
      slug: integrationClients.slug,
      name: integrationClients.name,
      status: integrationClients.status,
      scopes: integrationClients.scopes,
      organisationId: integrationClients.organisationId,
      organisationName: organisations.name,
      ownerUserId: integrationClients.ownerUserId,
      ownerName: users.displayName,
      lastSeenAt: integrationClients.lastSeenAt,
      lastSuccessfulRequestAt: integrationClients.lastSuccessfulRequestAt,
      createdAt: integrationClients.createdAt,
    })
    .from(integrationClients)
    .innerJoin(users, eq(users.id, integrationClients.ownerUserId))
    .leftJoin(organisations, eq(organisations.id, integrationClients.organisationId))
    .orderBy(desc(integrationClients.createdAt));
}

export async function getIntegrationClient(db: AppDatabase, actor: Actor, slug: string) {
  try {
    authorizePlatform(actor, 'platform.integrations.manage');
  } catch {
    return null;
  }

  const [row] = await db
    .select({
      id: integrationClients.id,
      slug: integrationClients.slug,
      name: integrationClients.name,
      description: integrationClients.description,
      status: integrationClients.status,
      scopes: integrationClients.scopes,
      organisationId: integrationClients.organisationId,
      organisationName: organisations.name,
      ownerUserId: integrationClients.ownerUserId,
      ownerName: users.displayName,
      lastSeenAt: integrationClients.lastSeenAt,
      lastSuccessfulRequestAt: integrationClients.lastSuccessfulRequestAt,
      suspendedAt: integrationClients.suspendedAt,
      suspendedReason: integrationClients.suspendedReason,
      revokedAt: integrationClients.revokedAt,
      revocationReason: integrationClients.revocationReason,
      createdAt: integrationClients.createdAt,
    })
    .from(integrationClients)
    .innerJoin(users, eq(users.id, integrationClients.ownerUserId))
    .leftJoin(organisations, eq(organisations.id, integrationClients.organisationId))
    .where(eq(integrationClients.slug, slug))
    .limit(1);

  return row ?? null;
}

export async function listIntegrationTokens(db: AppDatabase, actor: Actor, clientId: string) {
  try {
    authorizePlatform(actor, 'platform.integrations.manage');
  } catch {
    return [];
  }

  return db
    .select({
      id: integrationTokens.id,
      name: integrationTokens.name,
      prefix: integrationTokens.tokenPrefix,
      scopes: integrationTokens.scopes,
      expiresAt: integrationTokens.expiresAt,
      lastUsedAt: integrationTokens.lastUsedAt,
      revokedAt: integrationTokens.revokedAt,
      createdAt: integrationTokens.createdAt,
    })
    .from(integrationTokens)
    .where(eq(integrationTokens.clientId, clientId))
    .orderBy(desc(integrationTokens.createdAt));
}

export async function suspendIntegrationClient(
  db: AppDatabase,
  input: { actor: Actor; clientId: string; reason: string; now?: Date },
): Promise<{ ok: true } | ClientMutationFailure> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const now = input.now ?? new Date();
  const updated = await db
    .update(integrationClients)
    .set({
      status: 'suspended',
      suspendedAt: now,
      suspendedByUserId: input.actor.userId,
      suspendedReason: input.reason.slice(0, 500),
      updatedAt: now,
    })
    .where(and(eq(integrationClients.id, input.clientId), eq(integrationClients.status, 'active')))
    .returning({ id: integrationClients.id, slug: integrationClients.slug });

  if (updated.length === 0) {
    return { ok: false, code: 'conflict', message: 'Only an active integration can be suspended.' };
  }

  // Suspension stops traffic immediately, not at the next token expiry.
  await revokeAllTokensForClient(db, {
    actor: input.actor,
    clientId: input.clientId,
    reason: `Principal suspended: ${input.reason}`.slice(0, 500),
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.client.suspended',
    entityType: 'integration_client',
    entityId: input.clientId,
    metadata: { slug: updated[0]?.slug ?? null, reason: input.reason },
  });

  return { ok: true };
}

export async function resumeIntegrationClient(
  db: AppDatabase,
  input: { actor: Actor; clientId: string; now?: Date },
): Promise<{ ok: true } | ClientMutationFailure> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const now = input.now ?? new Date();
  const updated = await db
    .update(integrationClients)
    .set({
      status: 'active',
      suspendedAt: null,
      suspendedByUserId: null,
      suspendedReason: null,
      updatedAt: now,
    })
    .where(
      and(eq(integrationClients.id, input.clientId), eq(integrationClients.status, 'suspended')),
    )
    .returning({ id: integrationClients.id });

  if (updated.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      message: 'Only a suspended integration can be resumed. A revoked principal cannot return.',
    };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.client.resumed',
    entityType: 'integration_client',
    entityId: input.clientId,
    metadata: {},
  });

  return { ok: true };
}

/** Permanent. A revoked principal cannot be resumed; a new one must be created. */
export async function revokeIntegrationClient(
  db: AppDatabase,
  input: { actor: Actor; clientId: string; reason: string; now?: Date },
): Promise<{ ok: true } | ClientMutationFailure> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const now = input.now ?? new Date();
  const updated = await db
    .update(integrationClients)
    .set({
      status: 'revoked',
      revokedAt: now,
      revokedByUserId: input.actor.userId,
      revocationReason: input.reason.slice(0, 500),
      updatedAt: now,
    })
    .where(
      and(
        eq(integrationClients.id, input.clientId),
        sql`${integrationClients.status} <> 'revoked'`,
      ),
    )
    .returning({ id: integrationClients.id, slug: integrationClients.slug });

  if (updated.length === 0) {
    return { ok: false, code: 'conflict', message: 'That integration is already revoked.' };
  }

  const revokedCount = await revokeAllTokensForClient(db, {
    actor: input.actor,
    clientId: input.clientId,
    reason: `Principal revoked: ${input.reason}`.slice(0, 500),
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.client.revoked',
    entityType: 'integration_client',
    entityId: input.clientId,
    metadata: { slug: updated[0]?.slug ?? null, reason: input.reason, revokedTokens: revokedCount },
  });

  return { ok: true };
}

export type KillSwitchState = {
  engaged: boolean;
  engagedAt: Date | null;
  reason: string | null;
};

export async function getKillSwitch(db: AppDatabase): Promise<KillSwitchState> {
  const [row] = await db
    .select({
      engaged: integrationControls.killSwitchEngaged,
      engagedAt: integrationControls.engagedAt,
      reason: integrationControls.reason,
    })
    .from(integrationControls)
    .where(eq(integrationControls.id, KILL_SWITCH_ID))
    .limit(1);

  return {
    engaged: row?.engaged ?? false,
    engagedAt: row?.engagedAt ?? null,
    reason: row?.reason ?? null,
  };
}

/**
 * Platform-wide containment. Engaging it refuses every integration request; it
 * does not revoke principals or delete evidence, so the incident can be reviewed.
 */
export async function setKillSwitch(
  db: AppDatabase,
  input: { actor: Actor; engaged: boolean; reason: string; now?: Date },
): Promise<{ ok: true } | ClientMutationFailure> {
  try {
    authorizePlatform(input.actor, 'platform.integrations.manage');
  } catch {
    return { ok: false, code: 'forbidden' };
  }

  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return {
      ok: false,
      code: 'validation',
      fieldErrors: { reason: ['Record why the switch is changing state.'] },
    };
  }

  await db
    .insert(integrationControls)
    .values({
      id: KILL_SWITCH_ID,
      killSwitchEngaged: input.engaged,
      engagedAt: input.engaged ? now : null,
      engagedByUserId: input.engaged ? input.actor.userId : null,
      reason,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: integrationControls.id,
      set: {
        killSwitchEngaged: input.engaged,
        engagedAt: input.engaged ? now : null,
        engagedByUserId: input.engaged ? input.actor.userId : null,
        reason,
        updatedAt: now,
      },
    });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: input.engaged ? 'integration.kill_switch.engaged' : 'integration.kill_switch.released',
    entityType: 'integration_control',
    entityId: null,
    metadata: { reason },
  });

  return { ok: true };
}

/**
 * Resolves the principal's owner as a live actor. Called at the moment of every
 * write, so a demoted, suspended or deleted owner loses the integration's write
 * ability without anyone touching the integration record.
 */
export async function resolveOwnerActor(
  db: AppDatabase,
  ownerUserId: string,
): Promise<Actor | null> {
  const [owner] = await db
    .select({
      id: users.id,
      platformRole: users.platformRole,
      status: users.status,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, ownerUserId))
    .limit(1);

  if (!owner || owner.status !== 'active' || owner.deletedAt) return null;

  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, ownerUserId));

  return {
    userId: owner.id,
    platformRole: owner.platformRole,
    memberships: memberships.map((membership) => ({
      organisationId: membership.organisationId,
      role: membership.role,
      status: membership.status,
    })),
  };
}

export type IntegrationState =
  'not_configured' | 'configured_unverified' | 'verified' | 'suspended' | 'revoked' | 'unavailable';

export type IntegrationStatusView = {
  state: IntegrationState;
  label: string;
  detail: string;
  readOnly: boolean;
  writeMode: 'none' | 'approval_required';
  lastVerifiedAt: Date | null;
  killSwitchEngaged: boolean;
  enabledCapabilities: string[];
  pendingActions: number;
  liveTokens: number;
};

const WRITE_SCOPES = ['opportunities:write', 'actions:propose'] as const;

/**
 * Honest status. "verified" requires a real, authenticated request to have
 * succeeded; a stored credential alone is never evidence of a working link.
 */
export function deriveIntegrationStatus(input: {
  client: {
    status: 'active' | 'suspended' | 'revoked';
    scopes: readonly string[];
    lastSuccessfulRequestAt: Date | null;
  } | null;
  killSwitchEngaged: boolean;
  pendingActions: number;
  liveTokens: number;
}): IntegrationStatusView {
  const { client } = input;
  const writeMode = client?.scopes.some((scope) =>
    (WRITE_SCOPES as readonly string[]).includes(scope),
  )
    ? 'approval_required'
    : 'none';

  if (!client) {
    return {
      state: 'not_configured',
      label: 'Not configured',
      detail: 'No integration principal exists. A.E. cannot reach CARAVAN.',
      readOnly: true,
      writeMode: 'none',
      lastVerifiedAt: null,
      killSwitchEngaged: input.killSwitchEngaged,
      enabledCapabilities: [],
      pendingActions: input.pendingActions,
      liveTokens: input.liveTokens,
    };
  }

  const enabledCapabilities = capabilitiesForScopes(client.scopes).map(
    (capability) => capability.id,
  );

  if (client.status === 'revoked') {
    return {
      state: 'revoked',
      label: 'Revoked',
      detail: 'This principal is permanently revoked. All of its tokens are dead.',
      readOnly: true,
      writeMode: 'none',
      lastVerifiedAt: null,
      killSwitchEngaged: input.killSwitchEngaged,
      enabledCapabilities: [],
      pendingActions: input.pendingActions,
      liveTokens: input.liveTokens,
    };
  }

  if (client.status === 'suspended' || input.killSwitchEngaged) {
    return {
      state: 'suspended',
      label: 'Suspended',
      detail: input.killSwitchEngaged
        ? 'The platform kill switch is engaged. Every integration request is refused.'
        : 'This principal is suspended. Every request is refused until a human resumes it.',
      readOnly: true,
      writeMode: 'none',
      lastVerifiedAt: client.lastSuccessfulRequestAt,
      killSwitchEngaged: input.killSwitchEngaged,
      enabledCapabilities,
      pendingActions: input.pendingActions,
      liveTokens: input.liveTokens,
    };
  }

  if (!client.lastSuccessfulRequestAt) {
    return {
      state: 'configured_unverified',
      label: 'Configured, not yet verified',
      detail:
        'A principal exists but no authenticated request has succeeded. This is not a working connection.',
      readOnly: writeMode === 'none',
      writeMode,
      lastVerifiedAt: null,
      killSwitchEngaged: input.killSwitchEngaged,
      enabledCapabilities,
      pendingActions: input.pendingActions,
      liveTokens: input.liveTokens,
    };
  }

  return {
    state: 'verified',
    label: writeMode === 'none' ? 'Verified, read-only' : 'Verified, writes need approval',
    detail:
      writeMode === 'none'
        ? 'A real authenticated request succeeded. Only read capabilities are granted.'
        : 'A real authenticated request succeeded. Every write is held for human approval.',
    readOnly: writeMode === 'none',
    writeMode,
    lastVerifiedAt: client.lastSuccessfulRequestAt,
    killSwitchEngaged: input.killSwitchEngaged,
    enabledCapabilities,
    pendingActions: input.pendingActions,
    liveTokens: input.liveTokens,
  };
}

export async function countPendingActions(db: AppDatabase, clientId: string): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(integrationProposedActions)
    .where(
      and(
        eq(integrationProposedActions.clientId, clientId),
        eq(integrationProposedActions.status, 'pending'),
      ),
    );
  return Number(row?.value ?? 0);
}

/**
 * Token and pending-action counts for a page of clients. Two grouped queries
 * replace two queries per row, so the integrations list does not slow down as
 * the number of principals grows.
 */
export async function countClientActivity(
  db: AppDatabase,
  clientIds: string[],
): Promise<Map<string, { liveTokens: number; pendingActions: number }>> {
  const counts = new Map<string, { liveTokens: number; pendingActions: number }>();
  for (const id of clientIds) counts.set(id, { liveTokens: 0, pendingActions: 0 });
  if (clientIds.length === 0) return counts;

  const [tokens, actions] = await Promise.all([
    db
      .select({ clientId: integrationTokens.clientId, value: sql<number>`count(*)::int` })
      .from(integrationTokens)
      .where(
        and(inArray(integrationTokens.clientId, clientIds), isNull(integrationTokens.revokedAt)),
      )
      .groupBy(integrationTokens.clientId),
    db
      .select({
        clientId: integrationProposedActions.clientId,
        value: sql<number>`count(*)::int`,
      })
      .from(integrationProposedActions)
      .where(
        and(
          inArray(integrationProposedActions.clientId, clientIds),
          eq(integrationProposedActions.status, 'pending'),
        ),
      )
      .groupBy(integrationProposedActions.clientId),
  ]);

  for (const row of tokens) {
    const entry = counts.get(row.clientId);
    if (entry) entry.liveTokens = Number(row.value);
  }
  for (const row of actions) {
    const entry = counts.get(row.clientId);
    if (entry) entry.pendingActions = Number(row.value);
  }
  return counts;
}

export async function countLiveTokens(db: AppDatabase, clientId: string): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(integrationTokens)
    .where(and(eq(integrationTokens.clientId, clientId), isNull(integrationTokens.revokedAt)));
  return Number(row?.value ?? 0);
}
