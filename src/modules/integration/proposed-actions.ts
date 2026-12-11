import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import {
  integrationClients,
  integrationIdempotency,
  integrationProposedActions,
  opportunities,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { canPlatform } from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  createOpportunityDraft,
  uniqueOpportunitySlug,
  updateOpportunity,
} from '@/modules/opportunities/admin-service';
import { draftOpportunitySchema } from './capabilities';
import { resolveOwnerActor } from './clients';
import { scanUntrustedText, validateAgentProposal } from './ai-guard';
import type { IntegrationPrincipal } from './auth';
import type { HandlerResult } from './reads';

/** A proposed action expires quickly, so an approval cannot be used weeks later. */
export const ACTION_TTL_MS = 72 * 60 * 60 * 1000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Deterministic serialisation: keys sorted at every level, no whitespace.
 * The approval is bound to this hash, so any change to the stored payload is
 * detectable before execution.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
  return `{${entries.join(',')}}`;
}

export function payloadHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

function slugify(title: string): string {
  const base = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base.length >= 3 ? base : 'opportunity-draft';
}

async function readIdempotentResult(
  db: AppDatabase,
  clientId: string,
  key: string,
  capability: string,
  now: Date,
): Promise<{ entityId: string; entityType: string } | 'conflict' | null> {
  const [row] = await db
    .select({
      capability: integrationIdempotency.capability,
      entityId: integrationIdempotency.entityId,
      entityType: integrationIdempotency.entityType,
      expiresAt: integrationIdempotency.expiresAt,
    })
    .from(integrationIdempotency)
    .where(and(eq(integrationIdempotency.clientId, clientId), eq(integrationIdempotency.key, key)))
    .limit(1);

  if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
  if (row.capability !== capability) return 'conflict';
  return { entityId: row.entityId, entityType: row.entityType };
}

async function storeIdempotentResult(
  db: AppDatabase,
  input: {
    clientId: string;
    key: string;
    capability: string;
    entityType: string;
    entityId: string;
    now: Date;
  },
): Promise<void> {
  await db
    .insert(integrationIdempotency)
    .values({
      clientId: input.clientId,
      key: input.key,
      capability: input.capability,
      entityType: input.entityType,
      entityId: input.entityId,
      createdAt: input.now,
      expiresAt: new Date(input.now.getTime() + IDEMPOTENCY_TTL_MS),
    })
    .onConflictDoNothing();
}

export type WriteOutcome = HandlerResult & {
  entityType: string;
  entityId: string | null;
};

/**
 * Creates a draft on behalf of a human approver. Only reachable through an
 * approved proposal: there is no capability that calls this directly.
 */
async function executeDraftCreation(
  db: AppDatabase,
  input: { actor: Actor; payload: Record<string, unknown>; now: Date },
): Promise<{ ok: true; id: string } | { ok: false; reason: string; message: string }> {
  if (!canPlatform(input.actor.platformRole, 'platform.opportunities.create')) {
    return {
      ok: false,
      reason: 'approver_lacks_permission',
      message: 'The approver cannot create opportunities.',
    };
  }

  const parsed = draftOpportunitySchema.safeParse(input.payload);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'payload_invalid',
      message: 'The stored payload is no longer valid.',
    };
  }

  const values = parsed.data;
  const slug = await uniqueOpportunitySlug(db, slugify(values.title));

  const created = await createOpportunityDraft(db, {
    actor: input.actor,
    values: {
      ...values,
      slug,
      fundingCertainty: 'unknown',
      dataConfidence: 'unknown',
      geographicScope: values.geographicScope ?? 'national',
      amountIsEstimate: false,
    },
    now: input.now,
  });

  if (!created.ok) {
    return {
      ok: false,
      reason: `service_${created.code}`,
      message: 'The draft could not be created.',
    };
  }
  return { ok: true, id: created.id };
}

export type ProposeOutcome = WriteOutcome;

/**
 * Stores a proposed change for human decision. Nothing is applied here: the
 * target must already be a draft, and the payload is hashed so the approval is
 * bound to these exact bytes.
 */
export async function proposeAction(
  db: AppDatabase,
  input: {
    principal: IntegrationPrincipal;
    requestId: string;
    body: unknown;
    idempotencyKey: string;
    now?: Date;
  },
): Promise<ProposeOutcome> {
  const now = input.now ?? new Date();

  const previous = await readIdempotentResult(
    db,
    input.principal.clientId,
    input.idempotencyKey,
    'action.propose',
    now,
  );
  if (previous === 'conflict') {
    return {
      status: 409,
      body: { error: 'idempotency_conflict' },
      entityType: 'integration_request',
      entityId: null,
    };
  }
  if (previous) {
    return {
      status: 200,
      body: { id: previous.entityId, replayed: true, status: 'pending' },
      entityType: previous.entityType,
      entityId: previous.entityId,
    };
  }

  // An agent's output is validated, not trusted. Authority-bearing fields are
  // refused and recorded before anything is stored.
  const decision = validateAgentProposal(input.body);
  if (!decision.ok) {
    await recordAuditEvent(db, {
      actorType: 'integration',
      actorIntegrationId: input.principal.clientId,
      action: 'integration.action.rejected_agent',
      entityType: 'integration_request',
      entityId: null,
      metadata: {
        reason: decision.reason,
        fields: decision.fields ?? [],
        requestId: input.requestId,
      },
    });
    return {
      status: 400,
      body: {
        error: 'invalid_request',
        reason: decision.reason,
        fields: decision.fields ?? [],
      },
      entityType: 'integration_request',
      entityId: null,
    };
  }
  const proposal = decision.proposal;

  // An update must name an existing draft. A creation names no target.
  if (proposal.capability === 'opportunity.draft.update.propose') {
    const [target] = await db
      .select({
        id: opportunities.id,
        publicationStatus: opportunities.publicationStatus,
        deletedAt: opportunities.deletedAt,
      })
      .from(opportunities)
      .where(eq(opportunities.id, proposal.targetId))
      .limit(1);

    if (!target || target.deletedAt) {
      return {
        status: 404,
        body: { error: 'not_found' },
        entityType: 'opportunity',
        entityId: proposal.targetId,
      };
    }

    if (target.publicationStatus !== 'draft') {
      return {
        status: 409,
        body: { error: 'conflict', reason: 'only_drafts_can_be_proposed' },
        entityType: 'opportunity',
        entityId: target.id,
      };
    }
  }

  const hash = payloadHash(proposal.payload);
  const injection = scanUntrustedText(proposal.justification);

  const [row] = await db
    .insert(integrationProposedActions)
    .values({
      clientId: input.principal.clientId,
      idempotencyKey: input.idempotencyKey,
      capability: proposal.capability,
      targetType: proposal.targetType,
      targetId: proposal.capability === 'opportunity.draft.create' ? null : proposal.targetId,
      organisationId: input.principal.organisationId,
      payload: proposal.payload,
      payloadHash: hash,
      justification: proposal.justification,
      status: 'pending',
      requestId: input.requestId,
      requestedAt: now,
      expiresAt: new Date(now.getTime() + ACTION_TTL_MS),
    })
    .onConflictDoNothing()
    .returning({ id: integrationProposedActions.id });

  if (!row) {
    const raced = await readIdempotentResult(
      db,
      input.principal.clientId,
      input.idempotencyKey,
      'action.propose',
      now,
    );
    return {
      status: raced && raced !== 'conflict' ? 200 : 409,
      body: { error: raced && raced !== 'conflict' ? undefined : 'idempotency_conflict' },
      entityType: 'integration_proposed_action',
      entityId: raced && raced !== 'conflict' ? raced.entityId : null,
    };
  }

  await storeIdempotentResult(db, {
    clientId: input.principal.clientId,
    key: input.idempotencyKey,
    capability: 'action.propose',
    entityType: 'integration_proposed_action',
    entityId: row.id,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'integration',
    actorIntegrationId: input.principal.clientId,
    action: 'integration.action.proposed',
    entityType: 'integration_proposed_action',
    entityId: row.id,
    metadata: {
      capability: proposal.capability,
      targetType: proposal.targetType,
      targetId: proposal.capability === 'opportunity.draft.create' ? null : proposal.targetId,
      payloadHash: hash,
      requestId: input.requestId,
      // Free text written by an agent. Flagged, never interpreted.
      injectionSuspected: injection.suspicious,
      injectionSignals: injection.signals,
    },
  });

  return {
    status: 201,
    body: {
      id: row.id,
      status: 'pending',
      payloadHash: hash,
      expiresAt: new Date(now.getTime() + ACTION_TTL_MS).toISOString(),
      note: 'A human must approve this change. Nothing has been applied.',
    },
    entityType: 'integration_proposed_action',
    entityId: row.id,
  };
}

export type DecisionOutcome =
  | { ok: true; status: 'executed' | 'rejected' | 'expired'; message: string }
  | {
      ok: false;
      code: 'forbidden' | 'not_found' | 'conflict' | 'tampered' | 'execution_failed';
      message: string;
    };

async function decidePending(
  db: AppDatabase,
  input: { actionId: string; now: Date },
): Promise<
  | {
      ok: true;
      row: {
        id: string;
        clientId: string;
        capability: string;
        ownerUserId: string;
        targetId: string | null;
        payload: Record<string, unknown>;
        payloadHash: string;
        expiresAt: Date;
      };
    }
  | { ok: false; code: 'not_found' | 'conflict'; message: string }
> {
  const [row] = await db
    .select({
      id: integrationProposedActions.id,
      clientId: integrationProposedActions.clientId,
      capability: integrationProposedActions.capability,
      ownerUserId: integrationClients.ownerUserId,
      targetId: integrationProposedActions.targetId,
      payload: integrationProposedActions.payload,
      payloadHash: integrationProposedActions.payloadHash,
      status: integrationProposedActions.status,
      expiresAt: integrationProposedActions.expiresAt,
    })
    .from(integrationProposedActions)
    .innerJoin(integrationClients, eq(integrationClients.id, integrationProposedActions.clientId))
    .where(eq(integrationProposedActions.id, input.actionId))
    .limit(1);

  if (!row)
    return { ok: false, code: 'not_found', message: 'That proposed action does not exist.' };

  if (row.status !== 'pending') {
    return {
      ok: false,
      code: 'conflict',
      message: 'This action has already been decided. Approvals cannot be replayed.',
    };
  }

  if (row.expiresAt.getTime() <= input.now.getTime()) {
    await db
      .update(integrationProposedActions)
      .set({ status: 'expired', decidedAt: input.now })
      .where(
        and(
          eq(integrationProposedActions.id, input.actionId),
          eq(integrationProposedActions.status, 'pending'),
        ),
      );
    return {
      ok: false,
      code: 'conflict',
      message: 'This proposed action expired before it was reviewed.',
    };
  }

  return { ok: true, row };
}

/** Rejects a proposal. Nothing is applied, and the reason is recorded. */
export async function rejectProposedAction(
  db: AppDatabase,
  input: { actor: Actor; actionId: string; note: string; now?: Date },
): Promise<DecisionOutcome> {
  if (!canPlatform(input.actor.platformRole, 'platform.integrations.manage')) {
    return { ok: false, code: 'forbidden', message: 'You cannot decide integration actions.' };
  }

  const now = input.now ?? new Date();
  const pending = await decidePending(db, { actionId: input.actionId, now });
  if (!pending.ok) return pending;

  const updated = await db
    .update(integrationProposedActions)
    .set({
      status: 'rejected',
      decidedByUserId: input.actor.userId,
      decidedAt: now,
      decisionNote: input.note.trim().slice(0, 2_000) || null,
    })
    .where(
      and(
        eq(integrationProposedActions.id, input.actionId),
        eq(integrationProposedActions.status, 'pending'),
      ),
    )
    .returning({ id: integrationProposedActions.id });

  if (updated.length === 0) {
    return { ok: false, code: 'conflict', message: 'That action was decided by someone else.' };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.action.rejected',
    entityType: 'integration_proposed_action',
    entityId: input.actionId,
    metadata: { note: input.note.slice(0, 500) },
  });

  return { ok: true, status: 'rejected', message: 'The proposed change was rejected.' };
}

/**
 * Approves and executes. The approver becomes the actor, so the existing
 * opportunity service re-checks their live permissions. The stored payload is
 * re-hashed first: if it does not match the hash the integration proposed, the
 * action fails instead of applying altered content.
 */
export async function approveProposedAction(
  db: AppDatabase,
  input: { actor: Actor; actionId: string; note: string; now?: Date },
): Promise<DecisionOutcome> {
  if (!canPlatform(input.actor.platformRole, 'platform.integrations.manage')) {
    return { ok: false, code: 'forbidden', message: 'You cannot decide integration actions.' };
  }

  const now = input.now ?? new Date();
  const pending = await decidePending(db, { actionId: input.actionId, now });
  if (!pending.ok) return pending;
  const action = pending.row;

  if (payloadHash(action.payload) !== action.payloadHash) {
    await db
      .update(integrationProposedActions)
      .set({
        status: 'failed',
        decidedByUserId: input.actor.userId,
        decidedAt: now,
        failureReason: 'payload_hash_mismatch',
      })
      .where(eq(integrationProposedActions.id, action.id));

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'integration.action.tampered',
      entityType: 'integration_proposed_action',
      entityId: action.id,
      metadata: { reason: 'payload_hash_mismatch' },
    });

    return {
      ok: false,
      code: 'tampered',
      message: 'The stored payload no longer matches what was proposed. Nothing was applied.',
    };
  }

  // The owner must still be able to act. Suspending or demoting them stops the
  // integration without anyone editing the integration record.
  const owner = await resolveOwnerActor(db, action.ownerUserId);
  if (!owner) {
    await db
      .update(integrationProposedActions)
      .set({
        status: 'failed',
        decidedByUserId: input.actor.userId,
        decidedAt: now,
        failureReason: 'owner_inactive',
      })
      .where(eq(integrationProposedActions.id, action.id));

    return {
      ok: false,
      code: 'execution_failed',
      message: 'The principal owner is no longer active, so this change was not applied.',
    };
  }

  let execution: { ok: true; summary: string } | { ok: false; reason: string; message: string };

  if (action.capability === 'opportunity.draft.create') {
    const created = await executeDraftCreation(db, {
      actor: input.actor,
      payload: action.payload,
      now,
    });
    execution = created.ok
      ? { ok: true, summary: `Created draft opportunity ${created.id}.` }
      : created;
  } else if (action.capability === 'opportunity.draft.update.propose') {
    if (!action.targetId) {
      return { ok: false, code: 'conflict', message: 'This action has no target to change.' };
    }
    const applied = await applyDraftUpdate(db, {
      actor: input.actor,
      opportunityId: action.targetId,
      patch: action.payload,
      now,
    });
    execution = applied.ok
      ? { ok: true, summary: `Applied to draft opportunity ${action.targetId}.` }
      : applied;
  } else {
    return { ok: false, code: 'conflict', message: 'This action type cannot be executed.' };
  }

  if (!execution.ok) {
    await db
      .update(integrationProposedActions)
      .set({
        status: 'failed',
        decidedByUserId: input.actor.userId,
        decidedAt: now,
        failureReason: execution.reason,
      })
      .where(eq(integrationProposedActions.id, action.id));

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'integration.action.failed',
      entityType: 'integration_proposed_action',
      entityId: action.id,
      metadata: { reason: execution.reason },
    });

    return { ok: false, code: 'execution_failed', message: execution.message };
  }

  await db
    .update(integrationProposedActions)
    .set({
      status: 'executed',
      decidedByUserId: input.actor.userId,
      decidedAt: now,
      executedAt: now,
      decisionNote: input.note.trim().slice(0, 2_000) || null,
      executionSummary: execution.summary,
    })
    .where(eq(integrationProposedActions.id, action.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'integration.action.executed',
    entityType: 'integration_proposed_action',
    entityId: action.id,
    metadata: { targetId: action.targetId, capability: action.capability },
  });

  return { ok: true, status: 'executed', message: 'The change was applied to the draft.' };
}

/**
 * Executes a patch through the existing opportunity service. Only a draft can be
 * reached, and only the whitelisted descriptive fields can change.
 */
async function applyDraftUpdate(
  db: AppDatabase,
  input: { actor: Actor; opportunityId: string; patch: Record<string, unknown>; now: Date },
): Promise<{ ok: true } | { ok: false; reason: string; message: string }> {
  const [row] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, input.opportunityId))
    .limit(1);

  if (!row || row.deletedAt) {
    return { ok: false, reason: 'target_missing', message: 'The draft no longer exists.' };
  }
  if (row.publicationStatus !== 'draft') {
    return {
      ok: false,
      reason: 'target_not_draft',
      message: 'Only a draft can be changed through this action.',
    };
  }

  const current: Record<string, unknown> = {
    slug: row.slug,
    title: row.title,
    summary: row.summary ?? undefined,
    description: row.description ?? undefined,
    fundingType: row.fundingType,
    fundingModel: row.fundingModel ?? undefined,
    categoryId: row.categoryId ?? undefined,
    providerId: row.providerId ?? undefined,
    sourceId: row.sourceId ?? undefined,
    currencyCode: row.currencyCode ?? undefined,
    amountMin: row.amountMin ?? undefined,
    amountMax: row.amountMax ?? undefined,
    amountFixed: row.amountFixed ?? undefined,
    amountIsEstimate: row.amountIsEstimate,
    fundingCertainty: row.fundingCertainty,
    equityPercent: row.equityPercent ?? undefined,
    loanInterestRatePercent: row.loanInterestRatePercent ?? undefined,
    loanRepaymentTerms: row.loanRepaymentTerms ?? undefined,
    disbursementSchedule: row.disbursementSchedule ?? undefined,
    programmeBudgetAmount: row.programmeBudgetAmount ?? undefined,
    programmeBudgetCurrencyCode: row.programmeBudgetCurrencyCode ?? undefined,
    awardsAvailable: row.awardsAvailable ?? undefined,
    fundingDurationMonths: row.fundingDurationMonths ?? undefined,
    geographicScope: row.geographicScope,
    countryCode: row.countryCode ?? undefined,
    regionCode: row.regionCode ?? undefined,
    applicantTypes: row.applicantTypes,
    eligibilitySummary: row.eligibilitySummary ?? undefined,
    opensAt: row.opensAt ? row.opensAt.toISOString() : undefined,
    closesAt: row.closesAt ? row.closesAt.toISOString() : undefined,
    deadlineTimezone: row.deadlineTimezone ?? undefined,
    officialUrl: row.officialUrl,
    dataConfidence: row.dataConfidence,
  };

  const result = await updateOpportunity(db, {
    actor: input.actor,
    opportunityId: input.opportunityId,
    values: { ...current, ...input.patch },
    now: input.now,
  });

  if (!result.ok) {
    return {
      ok: false,
      reason: `service_${result.code}`,
      message: 'The change could not be applied. Nothing was written.',
    };
  }

  return { ok: true };
}

/** Marks stale proposals expired. Safe to call from a cron or on page load. */
export async function expireProposedActions(db: AppDatabase, now = new Date()): Promise<number> {
  const expired = await db
    .update(integrationProposedActions)
    .set({ status: 'expired', decidedAt: now })
    .where(
      and(
        eq(integrationProposedActions.status, 'pending'),
        lt(integrationProposedActions.expiresAt, now),
      ),
    )
    .returning({ id: integrationProposedActions.id });
  return expired.length;
}

export async function listProposedActions(
  db: AppDatabase,
  input: { actor: Actor; clientId?: string; status?: 'pending' | 'all' },
) {
  if (!canPlatform(input.actor.platformRole, 'platform.integrations.manage')) return [];

  const conditions = [];
  if (input.clientId) conditions.push(eq(integrationProposedActions.clientId, input.clientId));
  if (!input.status || input.status === 'pending') {
    conditions.push(eq(integrationProposedActions.status, 'pending'));
  }

  return db
    .select({
      id: integrationProposedActions.id,
      clientId: integrationProposedActions.clientId,
      capability: integrationProposedActions.capability,
      targetId: integrationProposedActions.targetId,
      payload: integrationProposedActions.payload,
      payloadHash: integrationProposedActions.payloadHash,
      justification: integrationProposedActions.justification,
      status: integrationProposedActions.status,
      requestedAt: integrationProposedActions.requestedAt,
      expiresAt: integrationProposedActions.expiresAt,
      decidedAt: integrationProposedActions.decidedAt,
      decisionNote: integrationProposedActions.decisionNote,
      failureReason: integrationProposedActions.failureReason,
    })
    .from(integrationProposedActions)
    .where(conditions.length > 0 ? and(...conditions) : sql`true`)
    .orderBy(desc(integrationProposedActions.requestedAt))
    .limit(100);
}

export async function getProposedAction(db: AppDatabase, actor: Actor, actionId: string) {
  if (!canPlatform(actor.platformRole, 'platform.integrations.manage')) return null;

  const [row] = await db
    .select()
    .from(integrationProposedActions)
    .where(eq(integrationProposedActions.id, actionId))
    .limit(1);
  return row ?? null;
}

/** Recent integration events for the administration view. Never includes bodies. */
export async function listIntegrationEvents(
  db: AppDatabase,
  input: { clientId: string; limit?: number },
) {
  const { auditEvents } = await import('@/server/db/schema');
  return db
    .select({
      id: auditEvents.id,
      action: auditEvents.action,
      entityType: auditEvents.entityType,
      entityId: auditEvents.entityId,
      metadata: auditEvents.metadata,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(and(eq(auditEvents.actorIntegrationId, input.clientId), isNull(auditEvents.actorUserId)))
    .orderBy(desc(auditEvents.createdAt))
    .limit(Math.min(Math.max(input.limit ?? 25, 1), 100));
}
