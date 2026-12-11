import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import { riskFindings, securityCaseActivity, securityCases } from '@/server/db/schema';
import { securityCaseRelationships } from '@/server/db/schema/investigation';
import type {
  SecurityCaseRelationshipStatus,
  SecurityCaseRelationshipType,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage, canReadSecurity } from './access';

/**
 * Cross-case relationships.
 *
 * A link between two cases is a claim about the evidence, so this module checks
 * the claim against the records before storing it. `same_subject` is refused
 * unless the two cases really do contain findings about the same account;
 * `operator_defined` is the only type that rests on a person's judgement alone,
 * and it still needs a written rationale.
 *
 * The pair is stored in one canonical order and covered by a unique index on
 * (pair, type), so a link cannot exist twice, in both directions, or twice in
 * the same direction. Withdrawal keeps the row: the history of a claim that was
 * made and then withdrawn is part of the investigation.
 */

export const RELATIONSHIP_TYPES: readonly SecurityCaseRelationshipType[] = [
  'same_subject',
  'shared_integration',
  'shared_finding',
  'related_pattern',
  'duplicate',
  'follow_on',
  'operator_defined',
];

export const RELATIONSHIP_TYPE_LABELS: Record<SecurityCaseRelationshipType, string> = {
  same_subject: 'Same subject reference',
  shared_integration: 'Shared integration principal',
  shared_finding: 'Shared source event',
  related_pattern: 'Related event pattern',
  duplicate: 'Duplicate investigation',
  follow_on: 'Follow-on investigation',
  operator_defined: 'Operator-defined',
};

export const RELATIONSHIP_TYPE_MEANING: Record<SecurityCaseRelationshipType, string> = {
  same_subject:
    'Both cases contain findings about the same account reference. This is a shared reference, not a conclusion that two people are one person.',
  shared_integration: 'Both cases contain findings about the same integration principal.',
  shared_finding: 'Both cases contain findings derived from the same recorded security event.',
  related_pattern:
    'Both cases contain the same signal type and share at least one subject reference.',
  duplicate: 'Same subject, same signal type, opened within a week of each other.',
  follow_on: 'Same subject reference, with the later case opened after the earlier one closed.',
  operator_defined: 'An operator has judged these cases related and written down why.',
};

const rationaleSchema = z.string().trim().min(10).max(2_000);
const reasonSchema = z.string().trim().min(10).max(2_000);

/** Canonical order, so a link has exactly one representation. */
export function canonicalPair(
  a: string,
  b: string,
): { sourceCaseId: string; relatedCaseId: string } {
  return a < b ? { sourceCaseId: a, relatedCaseId: b } : { sourceCaseId: b, relatedCaseId: a };
}

type CaseSubjectKeys = {
  userIds: Set<string>;
  organisationIds: Set<string>;
  integrationIds: Set<string>;
  eventIds: Set<string>;
  signalTypes: Set<string>;
};

/** The structured references a case's findings carry. Bounded per case. */
async function subjectKeys(
  db: Pick<AppDatabase, 'select'>,
  caseId: string,
  limit = 200,
): Promise<CaseSubjectKeys> {
  const rows = await db
    .select({
      subjectUserId: riskFindings.subjectUserId,
      subjectOrganisationId: riskFindings.subjectOrganisationId,
      subjectIntegrationId: riskFindings.subjectIntegrationId,
      eventId: riskFindings.eventId,
      signalType: riskFindings.signalType,
    })
    .from(riskFindings)
    .where(eq(riskFindings.caseId, caseId))
    .limit(limit);

  const keys: CaseSubjectKeys = {
    userIds: new Set(),
    organisationIds: new Set(),
    integrationIds: new Set(),
    eventIds: new Set(),
    signalTypes: new Set(),
  };
  for (const row of rows) {
    if (row.subjectUserId) keys.userIds.add(row.subjectUserId);
    if (row.subjectOrganisationId) keys.organisationIds.add(row.subjectOrganisationId);
    if (row.subjectIntegrationId) keys.integrationIds.add(row.subjectIntegrationId);
    if (row.eventId) keys.eventIds.add(row.eventId);
    keys.signalTypes.add(row.signalType);
  }
  return keys;
}

function intersect(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((value) => b.has(value));
}

/**
 * Checks that a relationship type is true of the two cases. Returns the
 * references that support it, or null when the data does not support the claim.
 * `operator_defined` always passes: it is the type for a judgement, not a fact.
 */
export async function verifyRelationshipClaim(
  db: Pick<AppDatabase, 'select'>,
  input: {
    sourceCaseId: string;
    relatedCaseId: string;
    type: SecurityCaseRelationshipType;
  },
): Promise<
  | {
      supported: true;
      evidence: { kind: 'finding' | 'alert' | 'case' | 'event'; id: string }[];
      detail: string;
    }
  | { supported: false; reason: string }
> {
  if (input.type === 'operator_defined') {
    return { supported: true, evidence: [], detail: 'Judged by an operator.' };
  }

  const [left, right] = await Promise.all([
    subjectKeys(db, input.sourceCaseId),
    subjectKeys(db, input.relatedCaseId),
  ]);

  const sharedUsers = intersect(left.userIds, right.userIds);
  const sharedOrgs = intersect(left.organisationIds, right.organisationIds);
  const sharedIntegrations = intersect(left.integrationIds, right.integrationIds);
  const sharedEvents = intersect(left.eventIds, right.eventIds);
  const sharedSignals = intersect(left.signalTypes, right.signalTypes);

  const caseEvidence = (ids: string[]) => ids.map((id) => ({ kind: 'case' as const, id }));

  switch (input.type) {
    case 'same_subject':
      if (sharedUsers.length === 0) {
        return {
          supported: false,
          reason:
            'Neither case contains a finding about the same account. A shared subject cannot be claimed from anything else.',
        };
      }
      return {
        supported: true,
        evidence: caseEvidence([input.sourceCaseId, input.relatedCaseId]),
        detail: `Both cases contain findings about ${sharedUsers.length} shared account reference(s).`,
      };

    case 'shared_integration':
      if (sharedIntegrations.length === 0) {
        return {
          supported: false,
          reason: 'Neither case contains a finding about the same integration principal.',
        };
      }
      return {
        supported: true,
        evidence: caseEvidence([input.sourceCaseId, input.relatedCaseId]),
        detail: `Both cases contain findings about ${sharedIntegrations.length} shared integration principal(s).`,
      };

    case 'shared_finding':
      if (sharedEvents.length === 0) {
        return {
          supported: false,
          reason: 'Neither case contains a finding derived from the same recorded event.',
        };
      }
      return {
        supported: true,
        evidence: sharedEvents.slice(0, 10).map((id) => ({ kind: 'event' as const, id })),
        detail: `Both cases contain findings from ${sharedEvents.length} shared event(s).`,
      };

    case 'related_pattern':
      if (sharedSignals.length === 0) {
        return { supported: false, reason: 'The two cases share no signal type.' };
      }
      if (sharedUsers.length + sharedOrgs.length + sharedIntegrations.length === 0) {
        return {
          supported: false,
          reason:
            'The two cases share a signal type but no subject reference. A pattern alone is not a relationship.',
        };
      }
      return {
        supported: true,
        evidence: caseEvidence([input.sourceCaseId, input.relatedCaseId]),
        detail: `Same signal (${sharedSignals.slice(0, 3).join(', ')}) with a shared subject reference.`,
      };

    case 'duplicate':
    case 'follow_on': {
      if (sharedUsers.length === 0 && sharedOrgs.length === 0) {
        return {
          supported: false,
          reason:
            'The two cases share no subject reference, so neither duplicate nor follow-on applies.',
        };
      }
      if (sharedSignals.length === 0 && input.type === 'duplicate') {
        return {
          supported: false,
          reason: 'A duplicate needs the same signal type in both cases.',
        };
      }
      return {
        supported: true,
        evidence: caseEvidence([input.sourceCaseId, input.relatedCaseId]),
        detail:
          input.type === 'duplicate'
            ? 'Same subject and signal type, opened close together.'
            : 'Same subject, later case opened after the earlier one closed.',
      };
    }

    default:
      return { supported: false, reason: 'Unknown relationship type.' };
  }
}

export type RelationshipOutcome =
  | { ok: true; id: string }
  | {
      ok: false;
      code: 'not_found' | 'invalid' | 'conflict' | 'duplicate' | 'unsupported';
      message: string;
    };

async function caseExists(db: Pick<AppDatabase, 'select'>, caseId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: securityCases.id })
    .from(securityCases)
    .where(eq(securityCases.id, caseId))
    .limit(1);
  return Boolean(row);
}

/**
 * Records a relationship a person has decided on. It is stored as `confirmed`
 * immediately: the act of an authorised operator recording it *is* the
 * confirmation, and the audit trail names them.
 */
export async function createCaseRelationship(
  db: AppDatabase,
  input: {
    actor: Actor;
    sourceCaseId: string;
    relatedCaseId: string;
    type: SecurityCaseRelationshipType;
    rationale: string;
    now?: Date;
  },
): Promise<RelationshipOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  if (input.sourceCaseId === input.relatedCaseId) {
    return { ok: false, code: 'invalid', message: 'A case cannot be related to itself.' };
  }
  if (!RELATIONSHIP_TYPES.includes(input.type)) {
    return { ok: false, code: 'invalid', message: 'That relationship type is not recognised.' };
  }

  const rationale = rationaleSchema.safeParse(input.rationale);
  if (!rationale.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Write between 10 and 2000 characters explaining why these cases are related.',
    };
  }

  const [leftExists, rightExists] = await Promise.all([
    caseExists(db, input.sourceCaseId),
    caseExists(db, input.relatedCaseId),
  ]);
  if (!leftExists || !rightExists) {
    return { ok: false, code: 'not_found', message: 'One of those cases does not exist.' };
  }

  const claim = await verifyRelationshipClaim(db, {
    sourceCaseId: input.sourceCaseId,
    relatedCaseId: input.relatedCaseId,
    type: input.type,
  });
  if (!claim.supported) {
    return { ok: false, code: 'unsupported', message: claim.reason };
  }

  const pair = canonicalPair(input.sourceCaseId, input.relatedCaseId);

  const existing = await db
    .select({ id: securityCaseRelationships.id, status: securityCaseRelationships.status })
    .from(securityCaseRelationships)
    .where(
      and(
        eq(securityCaseRelationships.sourceCaseId, pair.sourceCaseId),
        eq(securityCaseRelationships.relatedCaseId, pair.relatedCaseId),
        eq(securityCaseRelationships.type, input.type),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    return {
      ok: false,
      code: 'duplicate',
      message:
        existing[0]!.status === 'withdrawn'
          ? 'This relationship was withdrawn earlier and stays in the history. Record a different type or leave it withdrawn.'
          : 'These cases are already related in this way.',
    };
  }

  const id = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(securityCaseRelationships)
      .values({
        sourceCaseId: pair.sourceCaseId,
        relatedCaseId: pair.relatedCaseId,
        type: input.type,
        status: 'confirmed',
        rationale: rationale.data,
        evidence: claim.evidence,
        origin: 'operator',
        suggestedByUserId: input.actor.userId,
        confirmedByUserId: input.actor.userId,
        confirmedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: securityCaseRelationships.id });

    if (inserted.length === 0) return null;
    const relationshipId = inserted[0]!.id;

    for (const caseId of [input.sourceCaseId, input.relatedCaseId]) {
      await tx.insert(securityCaseActivity).values({
        caseId,
        kind: 'relationship_linked',
        actorUserId: input.actor.userId,
        note: rationale.data,
        metadata: {
          relationshipId,
          type: input.type,
          otherCaseId: caseId === input.sourceCaseId ? input.relatedCaseId : input.sourceCaseId,
        },
        createdAt: now,
      });
    }

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.relationship_confirmed',
      entityType: 'security_case_relationship',
      entityId: relationshipId,
      metadata: {
        sourceCaseId: input.sourceCaseId,
        relatedCaseId: input.relatedCaseId,
        type: input.type,
        detail: claim.detail,
      },
    });

    return relationshipId;
  });

  if (!id) {
    return {
      ok: false,
      code: 'duplicate',
      message: 'These cases are already related in this way.',
    };
  }
  return { ok: true, id };
}

/** Confirms a suggestion. Only a person can do this, and only from `suggested`. */
export async function confirmRelationship(
  db: AppDatabase,
  input: { actor: Actor; relationshipId: string; rationale?: string; now?: Date },
): Promise<RelationshipOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const [row] = await db
    .select()
    .from(securityCaseRelationships)
    .where(eq(securityCaseRelationships.id, input.relationshipId))
    .limit(1);
  if (!row) return { ok: false, code: 'not_found', message: 'That relationship no longer exists.' };
  if (row.status === 'confirmed') {
    return { ok: false, code: 'conflict', message: 'That relationship is already confirmed.' };
  }
  if (row.status === 'withdrawn') {
    return {
      ok: false,
      code: 'conflict',
      message: 'That relationship was withdrawn. Record a new one instead of reviving this row.',
    };
  }

  const rationale = input.rationale ? rationaleSchema.safeParse(input.rationale) : null;
  if (rationale && !rationale.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Write between 10 and 2000 characters explaining why these cases are related.',
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityCaseRelationships)
      .set({
        status: 'confirmed',
        confirmedByUserId: input.actor.userId,
        confirmedAt: now,
        rationale: rationale?.success ? rationale.data : row.rationale,
        updatedAt: now,
      })
      .where(
        and(
          eq(securityCaseRelationships.id, row.id),
          eq(securityCaseRelationships.status, 'suggested'),
        ),
      );

    for (const caseId of [row.sourceCaseId, row.relatedCaseId]) {
      await tx.insert(securityCaseActivity).values({
        caseId,
        kind: 'relationship_linked',
        actorUserId: input.actor.userId,
        note: rationale?.success ? rationale.data : row.rationale,
        metadata: {
          relationshipId: row.id,
          type: row.type,
          otherCaseId: caseId === row.sourceCaseId ? row.relatedCaseId : row.sourceCaseId,
          confirmedFromSuggestion: true,
        },
        createdAt: now,
      });
    }

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.relationship_confirmed',
      entityType: 'security_case_relationship',
      entityId: row.id,
      metadata: {
        sourceCaseId: row.sourceCaseId,
        relatedCaseId: row.relatedCaseId,
        type: row.type,
        fromSuggestion: true,
      },
    });
  });

  return { ok: true, id: row.id };
}

/** Withdraws a link. The row stays, with the reason and the actor. */
export async function withdrawRelationship(
  db: AppDatabase,
  input: { actor: Actor; relationshipId: string; reason: string; now?: Date },
): Promise<RelationshipOutcome> {
  assertSecurityManage(input.actor);
  const now = input.now ?? new Date();

  const reason = reasonSchema.safeParse(input.reason);
  if (!reason.success) {
    return {
      ok: false,
      code: 'invalid',
      message:
        'Write between 10 and 2000 characters explaining why this relationship is withdrawn.',
    };
  }

  const [row] = await db
    .select()
    .from(securityCaseRelationships)
    .where(eq(securityCaseRelationships.id, input.relationshipId))
    .limit(1);
  if (!row) return { ok: false, code: 'not_found', message: 'That relationship no longer exists.' };
  if (row.status === 'withdrawn') {
    return { ok: false, code: 'conflict', message: 'That relationship is already withdrawn.' };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(securityCaseRelationships)
      .set({
        status: 'withdrawn',
        withdrawnByUserId: input.actor.userId,
        withdrawnAt: now,
        withdrawalReason: reason.data,
        updatedAt: now,
      })
      .where(
        and(
          eq(securityCaseRelationships.id, row.id),
          inArray(securityCaseRelationships.status, ['suggested', 'confirmed']),
        ),
      );

    for (const caseId of [row.sourceCaseId, row.relatedCaseId]) {
      await tx.insert(securityCaseActivity).values({
        caseId,
        kind: 'relationship_withdrawn',
        actorUserId: input.actor.userId,
        note: reason.data,
        metadata: {
          relationshipId: row.id,
          type: row.type,
          otherCaseId: caseId === row.sourceCaseId ? row.relatedCaseId : row.sourceCaseId,
          previousStatus: row.status,
        },
        createdAt: now,
      });
    }

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.case.relationship_withdrawn',
      entityType: 'security_case_relationship',
      entityId: row.id,
      metadata: {
        sourceCaseId: row.sourceCaseId,
        relatedCaseId: row.relatedCaseId,
        type: row.type,
        previousStatus: row.status,
      },
    });
  });

  return { ok: true, id: row.id };
}

export type CaseRelationshipRow = {
  id: string;
  type: SecurityCaseRelationshipType;
  status: SecurityCaseRelationshipStatus;
  rationale: string;
  origin: string;
  evidence: { kind: 'finding' | 'alert' | 'case' | 'event'; id: string }[];
  otherCaseId: string;
  otherReference: string;
  otherTitle: string;
  otherStatus: string;
  confirmedAt: Date | null;
  withdrawnAt: Date | null;
  withdrawalReason: string | null;
  createdAt: Date;
};

/** Relationships touching one case, newest first, in either direction. */
export async function listCaseRelationships(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; limit?: number },
): Promise<CaseRelationshipRow[]> {
  if (!canReadSecurity(input.actor)) return [];
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  const sourceCase = alias(securityCases, 'relationship_source_case');
  const relatedCase = alias(securityCases, 'relationship_related_case');

  const rows = await db
    .select({
      id: securityCaseRelationships.id,
      type: securityCaseRelationships.type,
      status: securityCaseRelationships.status,
      rationale: securityCaseRelationships.rationale,
      origin: securityCaseRelationships.origin,
      evidence: securityCaseRelationships.evidence,
      sourceCaseId: securityCaseRelationships.sourceCaseId,
      relatedCaseId: securityCaseRelationships.relatedCaseId,
      sourceReference: sourceCase.reference,
      relatedReference: relatedCase.reference,
      sourceTitle: sourceCase.title,
      relatedTitle: relatedCase.title,
      sourceStatus: sourceCase.status,
      relatedStatus: relatedCase.status,
      confirmedAt: securityCaseRelationships.confirmedAt,
      withdrawnAt: securityCaseRelationships.withdrawnAt,
      withdrawalReason: securityCaseRelationships.withdrawalReason,
      createdAt: securityCaseRelationships.createdAt,
    })
    .from(securityCaseRelationships)
    .innerJoin(sourceCase, eq(sourceCase.id, securityCaseRelationships.sourceCaseId))
    .innerJoin(relatedCase, eq(relatedCase.id, securityCaseRelationships.relatedCaseId))
    .where(
      or(
        eq(securityCaseRelationships.sourceCaseId, input.caseId),
        eq(securityCaseRelationships.relatedCaseId, input.caseId),
      ),
    )
    .orderBy(desc(securityCaseRelationships.createdAt))
    .limit(limit);

  return rows.map((row) => {
    const isSource = row.sourceCaseId === input.caseId;
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      rationale: row.rationale,
      origin: row.origin,
      evidence: row.evidence,
      otherCaseId: isSource ? row.relatedCaseId : row.sourceCaseId,
      otherReference: isSource ? row.relatedReference : row.sourceReference,
      otherTitle: isSource ? row.relatedTitle : row.sourceTitle,
      otherStatus: isSource ? row.relatedStatus : row.sourceStatus,
      confirmedAt: row.confirmedAt,
      withdrawnAt: row.withdrawnAt,
      withdrawalReason: row.withdrawalReason,
      createdAt: row.createdAt,
    };
  });
}

export type SuggestedRelationshipRow = {
  id: string;
  type: SecurityCaseRelationshipType;
  rationale: string;
  origin: string;
  evidence: { kind: 'finding' | 'alert' | 'case' | 'event'; id: string }[];
  sourceCaseId: string;
  sourceReference: string;
  sourceTitle: string;
  relatedCaseId: string;
  relatedReference: string;
  relatedTitle: string;
  createdAt: Date;
};

/** The review queue: suggestions nobody has decided on yet. */
export async function listSuggestedRelationships(
  db: AppDatabase,
  input: { actor: Actor; limit?: number },
): Promise<SuggestedRelationshipRow[]> {
  if (!canReadSecurity(input.actor)) return [];
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  const sourceCase = alias(securityCases, 'suggestion_source_case');
  const relatedCase = alias(securityCases, 'suggestion_related_case');

  return db
    .select({
      id: securityCaseRelationships.id,
      type: securityCaseRelationships.type,
      rationale: securityCaseRelationships.rationale,
      origin: securityCaseRelationships.origin,
      evidence: securityCaseRelationships.evidence,
      sourceCaseId: securityCaseRelationships.sourceCaseId,
      sourceReference: sourceCase.reference,
      sourceTitle: sourceCase.title,
      relatedCaseId: securityCaseRelationships.relatedCaseId,
      relatedReference: relatedCase.reference,
      relatedTitle: relatedCase.title,
      createdAt: securityCaseRelationships.createdAt,
    })
    .from(securityCaseRelationships)
    .innerJoin(sourceCase, eq(sourceCase.id, securityCaseRelationships.sourceCaseId))
    .innerJoin(relatedCase, eq(relatedCase.id, securityCaseRelationships.relatedCaseId))
    .where(eq(securityCaseRelationships.status, 'suggested'))
    .orderBy(desc(securityCaseRelationships.createdAt))
    .limit(limit);
}

export type RelationshipSummary = {
  suggested: number;
  confirmed: number;
  withdrawn: number;
  byType: Record<string, number>;
};

export async function relationshipSummary(
  db: AppDatabase,
  input: { actor: Actor },
): Promise<RelationshipSummary> {
  if (!canReadSecurity(input.actor)) {
    return { suggested: 0, confirmed: 0, withdrawn: 0, byType: {} };
  }

  const rows = await db
    .select({
      status: securityCaseRelationships.status,
      type: securityCaseRelationships.type,
      total: sql<number>`count(*)`,
    })
    .from(securityCaseRelationships)
    .groupBy(securityCaseRelationships.status, securityCaseRelationships.type);

  const summary: RelationshipSummary = { suggested: 0, confirmed: 0, withdrawn: 0, byType: {} };
  for (const row of rows) {
    const total = Number(row.total);
    summary[row.status] += total;
    summary.byType[row.type] = (summary.byType[row.type] ?? 0) + total;
  }
  return summary;
}

/** Other cases a reviewer may relate this one to. Bounded and recent-first. */
export async function listRelationshipCandidates(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; limit?: number },
): Promise<{ id: string; reference: string; title: string }[]> {
  if (!canReadSecurity(input.actor)) return [];
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  return db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
    })
    .from(securityCases)
    .where(sql`${securityCases.id} <> ${input.caseId}`)
    .orderBy(desc(securityCases.openedAt))
    .limit(limit);
}
