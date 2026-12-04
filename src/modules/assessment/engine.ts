import "server-only";

import { createHash } from "node:crypto";

import { and, asc, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  eligibilityAssessmentCriteria,
  eligibilityAssessments,
  eligibilityCriteria,
  opportunities,
  organisations,
  type EligibilityCriterionResult,
  type EligibilityOutcome,
  type EligibilityRequirement,
  type OpportunityStatus,
} from "@/modules/database/schema";
import {
  getProfile,
  getProfileVersion,
  type ProfileSnapshot,
  type ProfileTarget,
} from "@/modules/profiles/service";

import {
  assessEligibility,
  ENGINE_VERSION,
  type AssessmentResult,
  type CriterionInput,
} from "./rules";

/**
 * Assessment engine.
 *
 * Loads the exact profile version and opportunity state, runs the pure rules,
 * hashes the canonical input, and stores the outcome with one row per
 * criterion. Identical inputs on the same day return the stored assessment
 * instead of creating a duplicate, so a result can always be reproduced.
 */

export interface AssessmentCriterionView {
  readonly criterionId: string | null;
  readonly criterionType: string;
  readonly requirement: EligibilityRequirement;
  readonly result: EligibilityCriterionResult;
  readonly explanation: string;
}

export interface AssessmentView {
  readonly id: string;
  readonly opportunityId: string;
  readonly opportunitySlug: string;
  readonly profileId: string;
  readonly profileVersion: number;
  readonly ownerType: "individual" | "organisation";
  readonly outcome: EligibilityOutcome;
  readonly summary: string;
  readonly engineVersion: string;
  readonly inputHash: string;
  readonly evaluatedAt: Date;
  readonly counts: {
    readonly total: number;
    readonly satisfied: number;
    readonly failed: number;
    readonly unknown: number;
  };
  readonly criteria: readonly AssessmentCriterionView[];
}

/** Stable JSON so the same input always hashes to the same value. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
  return `{${entries.join(",")}}`;
}

export function hashAssessmentInput(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function toCriterionInput(row: typeof eligibilityCriteria.$inferSelect): CriterionInput {
  return {
    id: row.id,
    criterionType: row.criterionType,
    requirement: row.requirement,
    applicantTypeSlug: row.applicantTypeSlug,
    countryCode: row.countryCode,
    regionId: row.regionId,
    cityId: row.cityId,
    organisationTypeSlug: row.organisationTypeSlug,
    businessStageSlug: row.businessStageSlug,
    sectorSlug: row.sectorSlug,
    organisationSize: row.organisationSize,
    minOrganisationAgeMonths: row.minOrganisationAgeMonths,
    maxOrganisationAgeMonths: row.maxOrganisationAgeMonths,
    label: row.label,
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function emptySnapshot(applicantTypeSlug: string): ProfileSnapshot {
  return {
    applicantTypeSlug,
    countryCode: null,
    regionId: null,
    cityId: null,
    industrySectorSlug: null,
    businessStageSlug: null,
    organisationSize: null,
    educationLevel: null,
    professionalCategory: null,
    yearEstablished: null,
    registrationStatus: null,
    fundingObjectives: [],
    sectors: [],
    fieldStates: {},
  };
}

async function loadView(db: Database, assessmentId: string): Promise<AssessmentView> {
  const [row] = await db
    .select({
      assessment: eligibilityAssessments,
      opportunitySlug: opportunities.slug,
    })
    .from(eligibilityAssessments)
    .innerJoin(opportunities, eq(opportunities.id, eligibilityAssessments.opportunityId))
    .where(eq(eligibilityAssessments.id, assessmentId))
    .limit(1);
  if (!row) throw new AppError("Assessment not found.", { code: "NOT_FOUND" });

  const criteriaRows = await db
    .select()
    .from(eligibilityAssessmentCriteria)
    .where(eq(eligibilityAssessmentCriteria.assessmentId, assessmentId))
    .orderBy(asc(eligibilityAssessmentCriteria.sortOrder));

  const a = row.assessment;
  return {
    id: a.id,
    opportunityId: a.opportunityId,
    opportunitySlug: row.opportunitySlug,
    profileId: a.profileId,
    profileVersion: a.profileVersion,
    ownerType: a.ownerType,
    outcome: a.outcome,
    summary: summaryFor(a.outcome),
    engineVersion: a.engineVersion,
    inputHash: a.inputHash,
    evaluatedAt: a.evaluatedAt,
    counts: {
      total: a.criteriaTotal,
      satisfied: a.criteriaSatisfied,
      failed: a.criteriaFailed,
      unknown: a.criteriaUnknown,
    },
    criteria: criteriaRows.map((c) => ({
      criterionId: c.criterionId,
      criterionType: c.criterionType,
      requirement: c.requirement,
      result: c.result,
      explanation: c.explanation,
    })),
  };
}

function summaryFor(outcome: EligibilityOutcome): string {
  switch (outcome) {
    case "eligible":
      return "Every stated mandatory requirement is satisfied by your profile.";
    case "potentially_eligible":
      return "You appear compatible, but some requirements need clarification from the funder.";
    case "ineligible":
      return "At least one mandatory requirement is not met.";
    default:
      return "Your profile is missing information needed to decide.";
  }
}

export interface AssessRequest {
  readonly opportunityId: string;
  readonly organisationId?: string | undefined;
  readonly profileVersion?: number | undefined;
}

export async function assessOpportunity(
  db: Database,
  actor: Actor,
  request: AssessRequest,
): Promise<AssessmentView> {
  const [opportunity] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, request.opportunityId))
    .limit(1);

  if (!opportunity || opportunity.status !== "published") {
    // Unpublished records are not exposed to applicants at all.
    throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
  }

  const target: ProfileTarget = request.organisationId
    ? { ownerType: "organisation", organisationId: request.organisationId }
    : { ownerType: "individual" };

  const current = await getProfile(db, actor, target);
  if (!current) {
    throw new AppError("Create an eligibility profile before assessing.", {
      code: "BAD_REQUEST",
    });
  }

  let snapshot: ProfileSnapshot = current;
  let profileVersion = current.version;
  if (request.profileVersion !== undefined) {
    const stored = await getProfileVersion(db, actor, target, request.profileVersion);
    if (!stored) {
      throw new AppError("Profile version not found.", { code: "NOT_FOUND" });
    }
    snapshot = stored.snapshot;
    profileVersion = stored.version;
  }

  let organisationTypeSlug: string | null = null;
  if (request.organisationId) {
    const [org] = await db
      .select({ type: organisations.organisationTypeSlug })
      .from(organisations)
      .where(eq(organisations.id, request.organisationId))
      .limit(1);
    organisationTypeSlug = org?.type ?? null;
  }

  const criterionRows = await db
    .select()
    .from(eligibilityCriteria)
    .where(eq(eligibilityCriteria.opportunityId, opportunity.id))
    .orderBy(asc(eligibilityCriteria.sortOrder));

  const criteria = criterionRows.map(toCriterionInput);
  const now = new Date();

  const result: AssessmentResult = assessEligibility({
    ownerType: current.ownerType,
    organisationTypeSlug,
    profile: snapshot,
    criteria,
    opportunity: {
      status: opportunity.status,
      closesAt: opportunity.closesAt,
      rollingDeadline: opportunity.rollingDeadline,
    },
    now,
  });

  const inputHash = hashAssessmentInput({
    engineVersion: ENGINE_VERSION,
    profileId: current.id,
    profileVersion,
    profile: snapshot,
    criteria,
    opportunity: {
      id: opportunity.id,
      status: opportunity.status,
      closesAt: opportunity.closesAt?.toISOString() ?? null,
      rollingDeadline: opportunity.rollingDeadline,
    },
    evaluatedOn: now.toISOString().slice(0, 10),
  });

  const [inserted] = await db
    .insert(eligibilityAssessments)
    .values({
      opportunityId: opportunity.id,
      profileId: current.id,
      profileVersion,
      ownerType: current.ownerType,
      userId: current.ownerType === "individual" ? actor.userId : null,
      organisationId:
        current.ownerType === "organisation" ? request.organisationId! : null,
      outcome: result.outcome,
      engineVersion: ENGINE_VERSION,
      inputHash,
      criteriaTotal: result.counts.total,
      criteriaSatisfied: result.counts.satisfied,
      criteriaFailed: result.counts.failed,
      criteriaUnknown: result.counts.unknown,
      opportunityStatusAtAssessment: opportunity.status as OpportunityStatus,
      closesAtAtAssessment: opportunity.closesAt,
      evaluatedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: eligibilityAssessments.id });

  if (!inserted) {
    const [existing] = await db
      .select({ id: eligibilityAssessments.id })
      .from(eligibilityAssessments)
      .where(
        and(
          eq(eligibilityAssessments.opportunityId, opportunity.id),
          eq(eligibilityAssessments.profileId, current.id),
          eq(eligibilityAssessments.profileVersion, profileVersion),
          eq(eligibilityAssessments.engineVersion, ENGINE_VERSION),
          eq(eligibilityAssessments.inputHash, inputHash),
        ),
      )
      .limit(1);
    if (!existing)
      throw new AppError("Assessment could not be stored.", { code: "INTERNAL" });
    return loadView(db, existing.id);
  }

  if (result.criteria.length > 0) {
    await db.insert(eligibilityAssessmentCriteria).values(
      result.criteria.map((row, index) => ({
        assessmentId: inserted.id,
        criterionId: UUID_PATTERN.test(row.criterionId) ? row.criterionId : null,
        criterionType: row.criterionType,
        requirement: row.requirement,
        result: row.result,
        explanation: row.explanation,
        sortOrder: index,
      })),
    );
  }

  return loadView(db, inserted.id);
}

export async function listAssessments(
  db: Database,
  actor: Actor,
  request: { organisationId?: string | undefined; limit?: number | undefined },
): Promise<readonly AssessmentView[]> {
  const limit = Math.min(Math.max(request.limit ?? 25, 1), 50);
  const scope = request.organisationId
    ? eq(eligibilityAssessments.organisationId, request.organisationId)
    : eq(eligibilityAssessments.userId, actor.userId);

  if (request.organisationId) {
    // Membership is enforced by getProfile; an empty profile means no access.
    const profile = await getProfile(db, actor, {
      ownerType: "organisation",
      organisationId: request.organisationId,
    });
    if (!profile) return [];
  }

  const rows = await db
    .select({ id: eligibilityAssessments.id })
    .from(eligibilityAssessments)
    .where(scope)
    .orderBy(desc(eligibilityAssessments.evaluatedAt))
    .limit(limit);

  return Promise.all(rows.map((row) => loadView(db, row.id)));
}

export async function getAssessment(
  db: Database,
  actor: Actor,
  assessmentId: string,
): Promise<AssessmentView> {
  const [row] = await db
    .select({
      id: eligibilityAssessments.id,
      userId: eligibilityAssessments.userId,
      organisationId: eligibilityAssessments.organisationId,
    })
    .from(eligibilityAssessments)
    .where(eq(eligibilityAssessments.id, assessmentId))
    .limit(1);

  if (!row) throw new AppError("Assessment not found.", { code: "NOT_FOUND" });

  if (row.organisationId) {
    const profile = await getProfile(db, actor, {
      ownerType: "organisation",
      organisationId: row.organisationId,
    });
    if (!profile) throw new AppError("Assessment not found.", { code: "NOT_FOUND" });
  } else if (row.userId !== actor.userId) {
    throw new AppError("Assessment not found.", { code: "NOT_FOUND" });
  }

  return loadView(db, row.id);
}

/** Reviewer view: assessments recorded against an opportunity, newest first. */
export async function listAssessmentsForOpportunity(
  db: Database,
  opportunityId: string,
  limit = 20,
): Promise<readonly AssessmentView[]> {
  const rows = await db
    .select({ id: eligibilityAssessments.id })
    .from(eligibilityAssessments)
    .where(eq(eligibilityAssessments.opportunityId, opportunityId))
    .orderBy(desc(eligibilityAssessments.evaluatedAt))
    .limit(Math.min(Math.max(limit, 1), 50));
  return Promise.all(rows.map((row) => loadView(db, row.id)));
}

export { emptySnapshot };
