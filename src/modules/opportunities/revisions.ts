import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { opportunityRevisions, users } from '@/server/db/schema';
import type { ActorType, PublicationStatus } from '@/server/db/schema/enums';

export type RevisionInput = {
  opportunityId: string;
  action: string;
  actorType?: ActorType;
  actorUserId?: string | null;
  fromStatus?: PublicationStatus | null;
  toStatus?: PublicationStatus | null;
  changedFields?: readonly string[];
  snapshot?: Record<string, unknown>;
  note?: string | null;
  now?: Date;
};

export type RevisionView = {
  id: string;
  action: string;
  actorType: ActorType;
  actorName: string | null;
  fromStatus: PublicationStatus | null;
  toStatus: PublicationStatus | null;
  changedFields: string[];
  snapshot: Record<string, unknown>;
  note: string | null;
  createdAt: Date;
};

/** Turns a column value into something JSONB can hold without losing meaning. */
export function serializeRevisionValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => serializeRevisionValue(item));
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      result[key] = serializeRevisionValue(entry);
    }
    return result;
  }
  return String(value);
}

/**
 * Compares two records field by field and returns only what changed, so the
 * history shows real edits rather than a full snapshot every time.
 */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: readonly string[],
): { changedFields: string[]; snapshot: Record<string, unknown> } {
  const changedFields: string[] = [];
  const snapshot: Record<string, unknown> = {};

  for (const field of fields) {
    const previous = serializeRevisionValue(before[field]);
    const next = serializeRevisionValue(after[field]);
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      changedFields.push(field);
      snapshot[field] = next;
    }
  }

  return { changedFields, snapshot };
}

export async function recordOpportunityRevision(
  db: AppDatabase,
  input: RevisionInput,
): Promise<void> {
  await db.insert(opportunityRevisions).values({
    opportunityId: input.opportunityId,
    action: input.action,
    actorType: input.actorType ?? 'user',
    actorUserId: input.actorUserId ?? null,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    changedFields: [...(input.changedFields ?? [])],
    snapshot: input.snapshot ?? {},
    note: input.note ?? null,
    createdAt: input.now ?? new Date(),
  });
}

export async function listRevisions(
  db: AppDatabase,
  opportunityId: string,
  limit = 100,
): Promise<RevisionView[]> {
  const rows = await db
    .select({
      id: opportunityRevisions.id,
      action: opportunityRevisions.action,
      actorType: opportunityRevisions.actorType,
      actorName: users.displayName,
      fromStatus: opportunityRevisions.fromStatus,
      toStatus: opportunityRevisions.toStatus,
      changedFields: opportunityRevisions.changedFields,
      snapshot: opportunityRevisions.snapshot,
      note: opportunityRevisions.note,
      createdAt: opportunityRevisions.createdAt,
    })
    .from(opportunityRevisions)
    .leftJoin(users, eq(opportunityRevisions.actorUserId, users.id))
    .where(eq(opportunityRevisions.opportunityId, opportunityId))
    .orderBy(asc(opportunityRevisions.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    changedFields: row.changedFields ?? [],
    snapshot: row.snapshot ?? {},
  }));
}
