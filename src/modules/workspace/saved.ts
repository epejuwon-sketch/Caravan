import { and, eq, inArray } from 'drizzle-orm';
import { fundingProviders, opportunities, savedOpportunities } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { publicVisibilityConditions } from '@/modules/opportunities/repository';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  savedOpportunityAllowance,
  resolvePlanContexts,
  type Allowance,
} from '@/modules/billing/allowances';
import { countLiveUsage, withUsageLock } from '@/modules/billing/usage';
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
  | { ok: true; saved: boolean }
  | { ok: false; code: 'not_found' | 'not_visible'; message: string }
  | {
      ok: false;
      code: 'limit_reached';
      message: string;
      used: number;
      limit: number;
      upgradeTo: string | null;
    };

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
    const now = input.now ?? new Date();
    const refusal = await saveWithinAllowance(db, {
      userId: input.actor.userId,
      opportunityId: input.opportunityId,
      now,
    });
    if (refusal) return refusal;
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

/**
 * Adds the save if the person has room for it.
 *
 * The count and the insert share one transaction holding a lock on the owner's
 * row, so two concurrent saves cannot both take the last slot. Re-saving an
 * opportunity that is already saved costs nothing and never fails on a limit.
 */
async function saveWithinAllowance(
  db: AppDatabase,
  input: { userId: string; opportunityId: string; now: Date },
): Promise<Extract<SaveOutcome, { ok: false; code: 'limit_reached' }> | null> {
  const contexts = await resolvePlanContexts(db, { userId: input.userId, now: input.now });
  const allowance: Allowance = savedOpportunityAllowance(contexts, input.userId, input.now);

  const [alreadySaved] = await db
    .select({ id: savedOpportunities.id })
    .from(savedOpportunities)
    .where(
      and(
        eq(savedOpportunities.userId, input.userId),
        eq(savedOpportunities.opportunityId, input.opportunityId),
      ),
    )
    .limit(1);
  if (alreadySaved) return null;

  return withUsageLock(db, allowance.subject, async (tx) => {
    const used = await countLiveUsage(tx, {
      subject: allowance.subject,
      metric: 'saved_opportunities',
    });

    if (allowance.limit !== undefined && allowance.limit !== null && used >= allowance.limit) {
      return {
        ok: false as const,
        code: 'limit_reached' as const,
        message: `Your plan saves ${allowance.limit} opportunities. Unsave one, or move to a plan with more room.`,
        used,
        limit: allowance.limit,
        upgradeTo: allowance.planCode,
      };
    }

    await tx
      .insert(savedOpportunities)
      .values({
        userId: input.userId,
        opportunityId: input.opportunityId,
        createdAt: input.now,
      })
      .onConflictDoNothing({
        target: [savedOpportunities.userId, savedOpportunities.opportunityId],
      });

    return null;
  });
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
