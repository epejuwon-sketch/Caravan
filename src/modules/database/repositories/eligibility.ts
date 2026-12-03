import "server-only";

import { asc, eq } from "drizzle-orm";

import type { Database } from "../client";
import {
  eligibilityCriteria,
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
  opportunityId: string,
  criteria: readonly CriterionInput[],
): Promise<EligibilityCriterion[]> {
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

export async function listCriteria(
  db: Database,
  opportunityId: string,
): Promise<EligibilityCriterion[]> {
  return db
    .select()
    .from(eligibilityCriteria)
    .where(eq(eligibilityCriteria.opportunityId, opportunityId))
    .orderBy(asc(eligibilityCriteria.sortOrder), asc(eligibilityCriteria.createdAt));
}
