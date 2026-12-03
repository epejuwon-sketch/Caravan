import "server-only";

import { asc, eq } from "drizzle-orm";

import {
  denyPrivate,
  isSystemContext,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  eligibilityCriteria,
  opportunities,
  type EligibilityCriterion,
  type NewEligibilityCriterion,
} from "../schema";

export type CriterionInput = Omit<
  NewEligibilityCriterion,
  "opportunityId" | "id" | "createdAt"
>;

/**
 * Replaces the full criterion set for an opportunity. Criteria are written as a
 * set because partial updates make "required" rules easy to lose silently.
 */
export async function replaceCriteria(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  criteria: readonly CriterionInput[],
): Promise<EligibilityCriterion[]> {
  requireSystemContext(context, ["admin_console"]);

  return db.transaction(async (tx) => {
    await tx
      .delete(eligibilityCriteria)
      .where(eq(eligibilityCriteria.opportunityId, opportunityId));
    if (criteria.length === 0) return [];
    return tx
      .insert(eligibilityCriteria)
      .values(
        criteria.map((criterion, index) => ({
          ...criterion,
          opportunityId,
          sortOrder: criterion.sortOrder ?? index,
        })),
      )
      .returning();
  });
}

/**
 * Eligibility rules for a draft opportunity describe an unpublished offer, so
 * only a PUBLISHED opportunity is readable by a user actor.
 */
export async function listCriteria(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<EligibilityCriterion[]> {
  if (!isSystemContext(context)) {
    const [row] = await db
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, opportunityId))
      .limit(1);
    if (!row || row.status !== "published") denyPrivate();
  }

  return db
    .select()
    .from(eligibilityCriteria)
    .where(eq(eligibilityCriteria.opportunityId, opportunityId))
    .orderBy(asc(eligibilityCriteria.sortOrder), asc(eligibilityCriteria.createdAt));
}
