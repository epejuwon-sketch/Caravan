import "server-only";

import { and, asc, eq } from "drizzle-orm";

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

/**
 * Public read of eligibility for a published opportunity. The join on
 * `opportunities.status` means a draft's criteria cannot be read by guessing
 * its id.
 */
export async function listPublishedCriteria(
  db: Database,
  opportunityId: string,
): Promise<EligibilityCriterion[]> {
  return db
    .select({
      id: eligibilityCriteria.id,
      opportunityId: eligibilityCriteria.opportunityId,
      criterionType: eligibilityCriteria.criterionType,
      requirement: eligibilityCriteria.requirement,
      applicantTypeSlug: eligibilityCriteria.applicantTypeSlug,
      countryCode: eligibilityCriteria.countryCode,
      regionId: eligibilityCriteria.regionId,
      cityId: eligibilityCriteria.cityId,
      organisationTypeSlug: eligibilityCriteria.organisationTypeSlug,
      businessStageSlug: eligibilityCriteria.businessStageSlug,
      sectorSlug: eligibilityCriteria.sectorSlug,
      organisationSize: eligibilityCriteria.organisationSize,
      minOrganisationAgeMonths: eligibilityCriteria.minOrganisationAgeMonths,
      maxOrganisationAgeMonths: eligibilityCriteria.maxOrganisationAgeMonths,
      label: eligibilityCriteria.label,
      details: eligibilityCriteria.details,
      sortOrder: eligibilityCriteria.sortOrder,
      createdAt: eligibilityCriteria.createdAt,
    })
    .from(eligibilityCriteria)
    .innerJoin(opportunities, eq(opportunities.id, eligibilityCriteria.opportunityId))
    .where(
      and(
        eq(eligibilityCriteria.opportunityId, opportunityId),
        eq(opportunities.status, "published"),
      ),
    )
    .orderBy(asc(eligibilityCriteria.sortOrder), asc(eligibilityCriteria.createdAt));
}
