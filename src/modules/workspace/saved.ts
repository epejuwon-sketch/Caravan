import { and, eq, inArray } from 'drizzle-orm';
import { fundingProviders, opportunities, savedOpportunities } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { publicVisibilityConditions } from '@/modules/opportunities/repository';
import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';

/** Which of these opportunities the user has already saved. */
export async function listSavedOpportunityIds(
  db: AppDatabase,
  userId: string,
  opportunityIds: readonly string[],
): Promise<string[]> {
  if (opportunityIds.length === 0) return [];

  const rows = await db
    .select({ opportunityId: savedOpportunities.opportunityId })
    .from(savedOpportunities)
    .where(
      and(
        eq(savedOpportunities.userId, userId),
        inArray(savedOpportunities.opportunityId, [...opportunityIds]),
      ),
    );

  return rows.map((row) => row.opportunityId);
}

export type SaveOutcome =
  { ok: true; saved: boolean } | { ok: false; code: 'not_found' | 'not_visible'; message: string };

/**
 * Saves or unsaves an opportunity for the current user. The unique key on
 * (user, opportunity) is the duplicate guard, so repeated clicks cannot create
 * two rows. Only publicly visible records can be saved.
 */
export async function toggleSavedOpportunity(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunityId: string;
    save: boolean;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<SaveOutcome> {
  const [visible] = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(and(eq(opportunities.id, input.opportunityId), ...publicVisibilityConditions))
    .limit(1);

  if (!visible) {
    return {
      ok: false,
      code: 'not_visible',
      message: 'That opportunity is not published, so it cannot be saved.',
    };
  }

  if (input.save) {
    await db
      .insert(savedOpportunities)
      .values({
        userId: input.actor.userId,
        opportunityId: input.opportunityId,
        createdAt: input.now ?? new Date(),
      })
      .onConflictDoNothing({
        target: [savedOpportunities.userId, savedOpportunities.opportunityId],
      });
  } else {
    await db
      .delete(savedOpportunities)
      .where(
        and(
          eq(savedOpportunities.userId, input.actor.userId),
          eq(savedOpportunities.opportunityId, input.opportunityId),
        ),
      );
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: input.save ? 'opportunity.saved' : 'opportunity.unsaved',
    entityType: 'opportunity',
    entityId: input.opportunityId,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, saved: input.save };
}

export type SavedOpportunityRow = {
  opportunityId: string;
  slug: string;
  title: string;
  fundingType: string;
  providerName: string | null;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  savedAt: Date;
};

/** Saved opportunities that are still publicly visible. */
export async function listSavedOpportunities(
  db: AppDatabase,
  userId: string,
): Promise<SavedOpportunityRow[]> {
  return db
    .select({
      opportunityId: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      fundingType: opportunities.fundingType,
      providerName: fundingProviders.name,
      closesAt: opportunities.closesAt,
      deadlineTimezone: opportunities.deadlineTimezone,
      savedAt: savedOpportunities.createdAt,
    })
    .from(savedOpportunities)
    .innerJoin(opportunities, eq(savedOpportunities.opportunityId, opportunities.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .where(and(eq(savedOpportunities.userId, userId), ...publicVisibilityConditions))
    .orderBy(savedOpportunities.createdAt);
}
