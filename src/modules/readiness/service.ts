import "server-only";

import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  organisations,
  readinessAssessmentRequirements,
  readinessAssessments,
  readinessRequirementClaims,
  readinessTemplateRequirements,
  readinessTemplates,
  type ReadinessClaimStatus,
  type ReadinessOutcome,
  type ReadinessRequirementStatus,
} from "@/modules/database/schema";
import {
  getProfile,
  type ProfileSnapshot,
  type ProfileTarget,
} from "@/modules/profiles/service";

import {
  READINESS_ENGINE_VERSION,
  evaluateReadiness,
  readinessSummary,
  type ReadinessSubject,
} from "./rules";
import { READINESS_TEMPLATES, templateFor } from "./templates";

/**
 * Readiness service.
 *
 * Access follows the eligibility profile: an individual may only read and write
 * their own readiness, an organisation only that of an organisation the actor
 * belongs to. Readiness never reads another applicant's documents, and a claim
 * is stored as the applicant's own statement.
 */

export interface ReadinessRequest {
  readonly organisationId?: string | undefined;
  readonly opportunityId?: string | undefined;
}

export interface ReadinessRequirementView {
  readonly code: string;
  readonly name: string;
  readonly mandatory: boolean;
  readonly status: ReadinessRequirementStatus;
  readonly explanation: string;
}

export interface ReadinessView {
  readonly id: string;
  readonly templateSlug: string;
  readonly templateVersion: number;
  readonly templateName: string;
  readonly profileId: string;
  readonly profileVersion: number;
  readonly ownerType: "individual" | "organisation";
  readonly opportunityId: string | null;
  readonly outcome: ReadinessOutcome;
  readonly summary: string;
  readonly engineVersion: string;
  readonly evaluatedAt: Date;
  readonly counts: {
    readonly total: number;
    readonly satisfied: number;
    readonly missing: number;
    readonly needingReview: number;
    readonly notApplicable: number;
  };
  readonly requirements: readonly ReadinessRequirementView[];
}

function targetFor(request: ReadinessRequest): ProfileTarget {
  return request.organisationId
    ? { ownerType: "organisation", organisationId: request.organisationId }
    : { ownerType: "individual" };
}

async function authoriseWrite(
  db: Database,
  actor: Actor,
  request: ReadinessRequest,
): Promise<void> {
  if (request.organisationId) {
    await requireOrganisationPermission(
      db,
      actor,
      request.organisationId,
      "application:modify",
    );
  }
}

async function ensurePublishedTemplates(db: Database): Promise<void> {
  for (const template of READINESS_TEMPLATES) {
    const [row] = await db
      .insert(readinessTemplates)
      .values({
        slug: template.slug,
        version: template.version,
        name: template.name,
        description: template.description,
        applicantTypes: [...template.applicantTypes],
        ownerType: template.ownerType,
        status: "published",
        publishedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning({ id: readinessTemplates.id });

    const templateId =
      row?.id ??
      (
        await db
          .select({ id: readinessTemplates.id })
          .from(readinessTemplates)
          .where(
            and(
              eq(readinessTemplates.slug, template.slug),
              eq(readinessTemplates.version, template.version),
            ),
          )
          .limit(1)
      )[0]?.id;
    if (!templateId)
      throw new AppError("Readiness template could not be stored.", { code: "INTERNAL" });

    if (template.requirements.length === 0) continue;
    await db
      .insert(readinessTemplateRequirements)
      .values(
        template.requirements.map((requirement, index) => ({
          templateId,
          code: requirement.code,
          name: requirement.name,
          description: requirement.description,
          mandatory: requirement.mandatory,
          profileField: requirement.profileField,
          applicantTypes: [...requirement.applicantTypes],
          verificationRequired: requirement.verificationRequired,
          sortOrder: index,
        })),
      )
      .onConflictDoNothing();
  }
}

async function loadClaims(
  db: Database,
  profileId: string,
): Promise<ReadonlyMap<string, ReadinessClaimStatus>> {
  const rows = await db
    .select({
      code: readinessRequirementClaims.requirementCode,
      status: readinessRequirementClaims.status,
    })
    .from(readinessRequirementClaims)
    .where(eq(readinessRequirementClaims.profileId, profileId));
  return new Map(rows.map((row) => [row.code, row.status]));
}

async function loadView(db: Database, assessmentId: string): Promise<ReadinessView> {
  const [row] = await db
    .select({
      assessment: readinessAssessments,
      templateName: readinessTemplates.name,
    })
    .from(readinessAssessments)
    .innerJoin(
      readinessTemplates,
      eq(readinessTemplates.id, readinessAssessments.templateId),
    )
    .where(eq(readinessAssessments.id, assessmentId))
    .limit(1);

  if (!row) throw new AppError("Readiness assessment not found.", { code: "NOT_FOUND" });

  const requirements = await db
    .select()
    .from(readinessAssessmentRequirements)
    .where(eq(readinessAssessmentRequirements.assessmentId, assessmentId))
    .orderBy(asc(readinessAssessmentRequirements.sortOrder));

  return {
    id: row.assessment.id,
    templateSlug: row.assessment.templateSlug,
    templateVersion: row.assessment.templateVersion,
    templateName: row.templateName,
    profileId: row.assessment.profileId,
    profileVersion: row.assessment.profileVersion,
    ownerType: row.assessment.ownerType,
    opportunityId: row.assessment.opportunityId,
    outcome: row.assessment.outcome,
    summary: readinessSummary(row.assessment.outcome),
    engineVersion: row.assessment.engineVersion,
    evaluatedAt: row.assessment.evaluatedAt,
    counts: {
      total: row.assessment.requirementsTotal,
      satisfied: row.assessment.requirementsSatisfied,
      missing: row.assessment.requirementsMissing,
      needingReview: row.assessment.requirementsNeedingReview,
      notApplicable: row.assessment.requirementsNotApplicable,
    },
    requirements: requirements.map((requirement) => ({
      code: requirement.requirementCode,
      name: requirement.requirementName,
      mandatory: requirement.mandatory,
      status: requirement.status,
      explanation: requirement.explanation,
    })),
  };
}

export async function assessReadiness(
  db: Database,
  actor: Actor,
  request: ReadinessRequest,
): Promise<ReadinessView> {
  const target = targetFor(request);
  const profile = await getProfile(db, actor, target);
  if (!profile) {
    throw new AppError("Create an eligibility profile before checking readiness.", {
      code: "BAD_REQUEST",
    });
  }

  await ensurePublishedTemplates(db);

  const snapshot: ProfileSnapshot = profile;
  const profileVersion = profile.version;

  const template = templateFor(profile.ownerType, snapshot.applicantTypeSlug);
  let organisationLegalName: string | null = null;
  if (profile.ownerType === "organisation" && request.organisationId) {
    const [organisation] = await db
      .select({ name: organisations.legalName })
      .from(organisations)
      .where(eq(organisations.id, request.organisationId))
      .limit(1);
    organisationLegalName = organisation?.name ?? null;
  }

  const subject: ReadinessSubject = {
    ownerType: profile.ownerType,
    applicantTypeSlug: snapshot.applicantTypeSlug,
    profile: snapshot,
    organisationLegalName,
    claims: await loadClaims(db, profile.id),
  };

  const evaluation = evaluateReadiness(subject, template);
  const [templateRow] = await db
    .select({ id: readinessTemplates.id })
    .from(readinessTemplates)
    .where(
      and(
        eq(readinessTemplates.slug, template.slug),
        eq(readinessTemplates.version, template.version),
      ),
    )
    .limit(1);
  if (!templateRow)
    throw new AppError("Readiness template missing.", { code: "INTERNAL" });

  const [inserted] = await db
    .insert(readinessAssessments)
    .values({
      templateId: templateRow.id,
      templateSlug: evaluation.templateSlug,
      templateVersion: evaluation.templateVersion,
      profileId: profile.id,
      profileVersion,
      ownerType: profile.ownerType,
      userId: profile.ownerType === "individual" ? actor.userId : null,
      organisationId:
        profile.ownerType === "organisation" ? (request.organisationId ?? null) : null,
      opportunityId: request.opportunityId ?? null,
      outcome: evaluation.outcome,
      engineVersion: READINESS_ENGINE_VERSION,
      inputHash: evaluation.inputHash,
      requirementsTotal: evaluation.counts.total,
      requirementsSatisfied: evaluation.counts.satisfied,
      requirementsMissing: evaluation.counts.missing,
      requirementsNeedingReview: evaluation.counts.needingReview,
      requirementsNotApplicable: evaluation.counts.notApplicable,
    })
    .onConflictDoNothing()
    .returning({ id: readinessAssessments.id });

  let assessmentId = inserted?.id;
  if (!assessmentId) {
    const [existing] = await db
      .select({ id: readinessAssessments.id })
      .from(readinessAssessments)
      .where(
        and(
          eq(readinessAssessments.templateId, templateRow.id),
          eq(readinessAssessments.profileId, profile.id),
          eq(readinessAssessments.profileVersion, profileVersion),
          eq(readinessAssessments.engineVersion, READINESS_ENGINE_VERSION),
          eq(readinessAssessments.inputHash, evaluation.inputHash),
        ),
      )
      .limit(1);
    if (!existing)
      throw new AppError("Readiness assessment could not be stored.", {
        code: "INTERNAL",
      });
    assessmentId = existing.id;
  } else {
    await db.insert(readinessAssessmentRequirements).values(
      evaluation.requirements.map((requirement) => ({
        assessmentId: assessmentId!,
        requirementCode: requirement.code,
        requirementName: requirement.name,
        mandatory: requirement.mandatory,
        status: requirement.status,
        explanation: requirement.explanation,
        sortOrder: requirement.sortOrder,
      })),
    );
    await recordAuditEvent(db, {
      eventType: "readiness.assessed",
      entityType: "readiness_assessment",
      entityId: assessmentId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: {
        template: template.slug,
        version: template.version,
        outcome: evaluation.outcome,
      },
    });
  }

  return loadView(db, assessmentId);
}

export async function listReadinessAssessments(
  db: Database,
  actor: Actor,
  request: ReadinessRequest,
  limit = 20,
): Promise<readonly ReadinessView[]> {
  const target = targetFor(request);
  const profile = await getProfile(db, actor, target);
  if (!profile) return [];

  const rows = await db
    .select({ id: readinessAssessments.id })
    .from(readinessAssessments)
    .where(eq(readinessAssessments.profileId, profile.id))
    .orderBy(desc(readinessAssessments.evaluatedAt))
    .limit(limit);

  return Promise.all(rows.map((row) => loadView(db, row.id)));
}

export async function getReadinessAssessment(
  db: Database,
  actor: Actor,
  assessmentId: string,
): Promise<ReadinessView> {
  const [row] = await db
    .select({
      profileId: readinessAssessments.profileId,
      organisationId: readinessAssessments.organisationId,
      ownerType: readinessAssessments.ownerType,
    })
    .from(readinessAssessments)
    .where(eq(readinessAssessments.id, assessmentId))
    .limit(1);
  if (!row) throw new AppError("Readiness assessment not found.", { code: "NOT_FOUND" });

  const target: ProfileTarget =
    row.ownerType === "organisation" && row.organisationId
      ? { ownerType: "organisation", organisationId: row.organisationId }
      : { ownerType: "individual" };
  const profile = await getProfile(db, actor, target);
  if (!profile || profile.id !== row.profileId) {
    throw new AppError("Readiness assessment not found.", { code: "NOT_FOUND" });
  }
  return loadView(db, assessmentId);
}

export interface ClaimRequest extends ReadinessRequest {
  readonly requirementCode: string;
  readonly status: ReadinessClaimStatus;
  readonly note?: string | undefined;
}

export async function setReadinessClaim(
  db: Database,
  actor: Actor,
  request: ClaimRequest,
): Promise<void> {
  await authoriseWrite(db, actor, request);
  const target = targetFor(request);
  const profile = await getProfile(db, actor, target);
  if (!profile) {
    throw new AppError("Create an eligibility profile before recording readiness.", {
      code: "BAD_REQUEST",
    });
  }

  const template = templateFor(profile.ownerType, profile.applicantTypeSlug);
  const requirement = template.requirements.find(
    (row) => row.code === request.requirementCode,
  );
  if (!requirement) {
    throw new AppError("That requirement is not on your readiness checklist.", {
      code: "BAD_REQUEST",
    });
  }
  if (requirement.profileField !== null) {
    throw new AppError("This requirement is taken from your profile, not claimed.", {
      code: "BAD_REQUEST",
    });
  }

  await db
    .insert(readinessRequirementClaims)
    .values({
      profileId: profile.id,
      requirementCode: request.requirementCode,
      status: request.status,
      note: request.note ?? null,
    })
    .onConflictDoUpdate({
      target: [
        readinessRequirementClaims.profileId,
        readinessRequirementClaims.requirementCode,
      ],
      set: { status: request.status, note: request.note ?? null, updatedAt: new Date() },
    });

  await recordAuditEvent(db, {
    eventType: "readiness.claim_recorded",
    entityType: "eligibility_profile",
    entityId: profile.id,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { requirement: request.requirementCode, status: request.status },
  });
}

export async function clearReadinessClaims(
  db: Database,
  actor: Actor,
  request: ReadinessRequest,
): Promise<void> {
  await authoriseWrite(db, actor, request);
  const profile = await getProfile(db, actor, targetFor(request));
  if (!profile) return;
  const codes = templateFor(profile.ownerType, profile.applicantTypeSlug)
    .requirements.filter((row) => row.profileField === null)
    .map((row) => row.code);
  if (codes.length === 0) return;
  await db
    .delete(readinessRequirementClaims)
    .where(
      and(
        eq(readinessRequirementClaims.profileId, profile.id),
        inArray(readinessRequirementClaims.requirementCode, codes),
      ),
    );
}
