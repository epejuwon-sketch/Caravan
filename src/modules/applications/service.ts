import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import { assessOpportunity } from "@/modules/assessment/engine";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  applicationBudgetItems,
  applicationFundingRequests,
  applicationQuestions,
  applicationResponses,
  applications,
  applicationStatusHistory,
  applicationTasks,
  fundingProviders,
  opportunities,
  opportunityRequiredDocuments,
  type Application,
  type ApplicationStatus,
} from "@/modules/database/schema";
import { getProfile } from "@/modules/profiles/service";
import { assessReadiness } from "@/modules/readiness/service";

import { requireApplication, assertApplicantMayEdit } from "./access";
import { deriveChecklist, checklistSummary, type ChecklistItem } from "./checklist";
import {
  assertTransitionOrConflict,
  canTransition,
  type TransitionActor,
} from "./lifecycle";

/**
 * Application service.
 *
 * Creating an application records what the platform already knows — the
 * opportunity, the profile it was prepared against and the assessments current
 * at that moment — and nothing else. Submission is a separate, explicit act by
 * the applicant: CARAVAN cannot see a funder's portal, so the record says who
 * told us it was submitted and when, never that a funder received it.
 */

export interface ApplicationRequest {
  readonly organisationId?: string | undefined;
}

export interface CreateApplicationInput extends ApplicationRequest {
  readonly opportunityId: string;
}

export interface OpportunityBrief {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly providerName: string;
  readonly status: string;
  readonly closesAt: Date | null;
  readonly rollingDeadline: boolean;
  readonly deadlineTimezone: string;
  readonly applicationUrl: string | null;
  readonly lastSourceCheckedAt: Date | null;
}

export interface ApplicationSummary {
  readonly id: string;
  readonly status: ApplicationStatus;
  readonly attempt: number;
  readonly reference: string | null;
  readonly submittedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly opportunity: OpportunityBrief;
}

export interface HistoryEntry {
  readonly id: string;
  readonly fromStatus: ApplicationStatus | null;
  readonly toStatus: ApplicationStatus;
  readonly actorCapability: string;
  readonly note: string | null;
  readonly createdAt: Date;
}

export interface QuestionView {
  readonly id: string;
  readonly position: number;
  readonly prompt: string;
  readonly guidance: string | null;
  readonly questionType: string;
  readonly required: boolean;
  readonly wordLimit: number | null;
  readonly characterLimit: number | null;
  readonly response: {
    readonly body: string;
    readonly status: "draft" | "ready";
    readonly version: number;
    readonly updatedAt: Date;
  } | null;
}

export interface BudgetLineView {
  readonly id: string;
  readonly position: number;
  readonly label: string;
  readonly description: string | null;
  readonly justification: string | null;
  readonly quantity: string;
  readonly unitCostMinor: number;
  readonly totalMinor: number;
  readonly contribution: "requested" | "applicant" | "other";
  readonly notes: string | null;
}

export interface BudgetView {
  readonly requestedAmountMinor: number | null;
  readonly currencyCode: string | null;
  readonly notes: string | null;
  readonly lines: readonly BudgetLineView[];
}

export interface TaskView {
  readonly id: string;
  readonly kind: "task" | "milestone";
  readonly title: string;
  readonly description: string | null;
  readonly status: "open" | "in_progress" | "done" | "cancelled";
  readonly priority: "high" | "medium" | "low";
  readonly dueAt: Date | null;
  readonly dueSource: "funder" | "applicant";
  readonly completedAt: Date | null;
}

export interface ApplicationWorkspace extends ApplicationSummary {
  readonly ownerType: "individual" | "organisation";
  readonly organisationId: string | null;
  readonly eligibility: { readonly id: string; readonly outcome: string } | null;
  readonly readiness: { readonly id: string; readonly outcome: string } | null;
  readonly checklist: readonly ChecklistItem[];
  readonly checklistSummary: {
    readonly done: number;
    readonly outstanding: number;
    readonly blocked: number;
  };
  readonly history: readonly HistoryEntry[];
  readonly questions: readonly QuestionView[];
  readonly budget: BudgetView;
  readonly tasks: readonly TaskView[];
  readonly allowedTransitions: readonly ApplicationStatus[];
  readonly requiredDocuments: readonly {
    readonly label: string;
    readonly applicantTypeSlug: string | null;
    readonly mandatory: boolean;
  }[];
}

function ownerTarget(request: ApplicationRequest): {
  ownerType: "individual" | "organisation";
  organisationId: string | null;
} {
  return request.organisationId
    ? { ownerType: "organisation", organisationId: request.organisationId }
    : { ownerType: "individual", organisationId: null };
}

async function authoriseOwner(
  db: Database,
  actor: Actor,
  request: ApplicationRequest,
  permission: "application:modify" | "application:view",
): Promise<void> {
  if (!request.organisationId) return;
  await requireOrganisationPermission(db, actor, request.organisationId, permission);
}

export async function loadOpportunityBrief(
  db: Database,
  opportunityId: string,
): Promise<OpportunityBrief> {
  const [row] = await db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      status: opportunities.status,
      closesAt: opportunities.closesAt,
      rollingDeadline: opportunities.rollingDeadline,
      deadlineTimezone: opportunities.deadlineTimezone,
      applicationUrl: opportunities.applicationUrl,
      lastSourceCheckedAt: opportunities.lastSourceCheckedAt,
      providerName: fundingProviders.displayName,
    })
    .from(opportunities)
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(eq(opportunities.id, opportunityId))
    .limit(1);

  if (!row) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
  const { providerName, ...rest } = row;
  return { ...rest, providerName };
}

/**
 * A published opportunity is the only kind an applicant can start. An expired
 * deadline is reported as a conflict rather than a 404, because the record
 * exists and the reason matters to the applicant.
 */
function assertOpportunityOpen(brief: OpportunityBrief, now: Date): void {
  if (brief.status !== "published") {
    throw new AppError("This opportunity is not open for applications.", {
      code: "CONFLICT",
    });
  }
  if (brief.closesAt !== null && brief.closesAt.getTime() <= now.getTime()) {
    throw new AppError(
      `This opportunity closed on ${brief.closesAt.toISOString().slice(0, 10)}.`,
      { code: "CONFLICT" },
    );
  }
}

export async function createApplication(
  db: Database,
  actor: Actor,
  input: CreateApplicationInput,
): Promise<ApplicationSummary> {
  await authoriseOwner(db, actor, input, "application:modify");
  const brief = await loadOpportunityBrief(db, input.opportunityId);
  assertOpportunityOpen(brief, new Date());

  const owner = ownerTarget(input);

  const [live] = await db
    .select({ id: applications.id })
    .from(applications)
    .where(
      and(
        eq(applications.opportunityId, input.opportunityId),
        owner.ownerType === "organisation"
          ? eq(applications.ownerOrganisationId, owner.organisationId as string)
          : eq(applications.ownerUserId, actor.userId),
        sql`${applications.status} not in ('rejected', 'withdrawn', 'closed')`,
      ),
    )
    .limit(1);

  if (live) {
    throw new AppError(
      "You already have a live application for this opportunity. Open it to continue.",
      { code: "CONFLICT", details: { applicationId: live.id } },
    );
  }

  const [attemptRow] = await db
    .select({ attempt: sql<number>`coalesce(max(${applications.attempt}), 0)` })
    .from(applications)
    .where(
      and(
        eq(applications.opportunityId, input.opportunityId),
        owner.ownerType === "organisation"
          ? eq(applications.ownerOrganisationId, owner.organisationId as string)
          : eq(applications.ownerUserId, actor.userId),
      ),
    );

  const profile = await getProfile(
    db,
    actor,
    owner.organisationId
      ? { ownerType: "organisation", organisationId: owner.organisationId }
      : { ownerType: "individual" },
  ).catch(() => null);

  const readiness = await assessReadiness(db, actor, {
    organisationId: owner.organisationId ?? undefined,
    opportunityId: input.opportunityId,
  }).catch(() => null);

  const eligibility = await assessOpportunity(db, actor, {
    opportunityId: input.opportunityId,
    organisationId: owner.organisationId ?? undefined,
  }).catch(() => null);

  const attempt = Number(attemptRow?.attempt ?? 0) + 1;

  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(applications)
      .values({
        opportunityId: input.opportunityId,
        ownerUserId: owner.ownerType === "individual" ? actor.userId : null,
        ownerOrganisationId: owner.organisationId,
        applicantProfileId: profile?.id ?? null,
        eligibilityAssessmentId: eligibility?.id ?? null,
        readinessAssessmentId: readiness?.id ?? null,
        attempt,
      })
      .returning();

    if (!row)
      throw new AppError("Application insert returned no row.", { code: "INTERNAL" });

    await tx.insert(applicationStatusHistory).values({
      applicationId: row.id,
      fromStatus: null,
      toStatus: "draft",
      actorType: "user",
      actorUserId: actor.userId,
      actorCapability: "applicant",
      note: "application created",
    });

    await recordAuditEvent(tx, {
      eventType: "application.created",
      entityType: "application",
      entityId: row.id,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { opportunityId: input.opportunityId, attempt },
    });

    return row;
  });

  return {
    id: created.id,
    status: created.status,
    attempt: created.attempt,
    reference: created.reference,
    submittedAt: created.submittedAt,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
    opportunity: brief,
  };
}

export async function listApplications(
  db: Database,
  actor: Actor,
  request: ApplicationRequest = {},
): Promise<readonly ApplicationSummary[]> {
  await authoriseOwner(db, actor, request, "application:view");

  const rows = await db
    .select({
      application: applications,
      opportunity: opportunities,
      providerName: fundingProviders.displayName,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(
      request.organisationId
        ? eq(applications.ownerOrganisationId, request.organisationId)
        : eq(applications.ownerUserId, actor.userId),
    )
    .orderBy(desc(applications.updatedAt));

  return rows.map(({ application, opportunity, providerName }) => ({
    id: application.id,
    status: application.status,
    attempt: application.attempt,
    reference: application.reference,
    submittedAt: application.submittedAt,
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
    opportunity: {
      id: opportunity.id,
      slug: opportunity.slug,
      title: opportunity.title,
      providerName,
      status: opportunity.status,
      closesAt: opportunity.closesAt,
      rollingDeadline: opportunity.rollingDeadline,
      deadlineTimezone: opportunity.deadlineTimezone,
      applicationUrl: opportunity.applicationUrl,
      lastSourceCheckedAt: opportunity.lastSourceCheckedAt,
    },
  }));
}

export async function getApplicationWorkspace(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<ApplicationWorkspace> {
  const { application } = await requireApplication(db, actor, applicationId, "read");
  return buildWorkspace(db, application);
}

/**
 * Assembles the workspace from a row the caller has already authorised. Review
 * code uses this after its own reviewer check, so there is one assembly path.
 */
export async function buildWorkspace(
  db: Database,
  application: Application,
): Promise<ApplicationWorkspace> {
  const brief = await loadOpportunityBrief(db, application.opportunityId);

  const [
    historyRows,
    questionRows,
    responseRows,
    budgetRows,
    requestRows,
    taskRows,
    docRows,
  ] = await Promise.all([
    db
      .select()
      .from(applicationStatusHistory)
      .where(eq(applicationStatusHistory.applicationId, application.id))
      .orderBy(desc(applicationStatusHistory.createdAt)),
    db
      .select()
      .from(applicationQuestions)
      .where(eq(applicationQuestions.applicationId, application.id))
      .orderBy(asc(applicationQuestions.position)),
    db
      .select()
      .from(applicationResponses)
      .where(eq(applicationResponses.applicationId, application.id)),
    db
      .select()
      .from(applicationBudgetItems)
      .where(eq(applicationBudgetItems.applicationId, application.id))
      .orderBy(asc(applicationBudgetItems.position)),
    db
      .select()
      .from(applicationFundingRequests)
      .where(eq(applicationFundingRequests.applicationId, application.id))
      .limit(1),
    db
      .select()
      .from(applicationTasks)
      .where(eq(applicationTasks.applicationId, application.id))
      .orderBy(asc(applicationTasks.dueAt)),
    db
      .select({
        label: opportunityRequiredDocuments.label,
        categorySlug: opportunityRequiredDocuments.documentCategorySlug,
        applicantTypeSlug: opportunityRequiredDocuments.applicantTypeSlug,
        mandatory: opportunityRequiredDocuments.mandatory,
      })
      .from(opportunityRequiredDocuments)
      .where(eq(opportunityRequiredDocuments.opportunityId, application.opportunityId)),
  ]);

  const responsesByQuestion = new Map(responseRows.map((row) => [row.questionId, row]));
  const questions: QuestionView[] = questionRows.map((question) => {
    const response = responsesByQuestion.get(question.id);
    return {
      id: question.id,
      position: question.position,
      prompt: question.prompt,
      guidance: question.guidance,
      questionType: question.questionType,
      required: question.required,
      wordLimit: question.wordLimit,
      characterLimit: question.characterLimit,
      response: response
        ? {
            body: response.body,
            status: response.status,
            version: response.version,
            updatedAt: response.updatedAt,
          }
        : null,
    };
  });

  const fundingRequest = requestRows[0] ?? null;
  const budget: BudgetView = {
    requestedAmountMinor: fundingRequest?.requestedAmountMinor ?? null,
    currencyCode: fundingRequest?.currencyCode ?? null,
    notes: fundingRequest?.notes ?? null,
    lines: budgetRows.map((line) => ({
      id: line.id,
      position: line.position,
      label: line.label,
      description: line.description,
      justification: line.justification,
      quantity: line.quantity,
      unitCostMinor: line.unitCostMinor,
      totalMinor: line.totalMinor,
      contribution: line.contribution,
      notes: line.notes,
    })),
  };

  const requiredDocuments = docRows.map((doc) => ({
    label: doc.label ?? doc.categorySlug.replaceAll("_", " "),
    applicantTypeSlug: doc.applicantTypeSlug,
    mandatory: doc.mandatory,
  }));

  const checklist = deriveChecklist({
    status: application.status,
    eligibility: application.eligibilityAssessmentId
      ? { outcome: await assessmentOutcome(db, application.eligibilityAssessmentId) }
      : null,
    readiness: application.readinessAssessmentId
      ? {
          requirements: await readinessRequirements(
            db,
            application.readinessAssessmentId,
          ),
        }
      : null,
    requiredDocuments,
    questions: questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      required: question.required,
      responseStatus: question.response?.status ?? null,
    })),
    budget: {
      itemCount: budget.lines.length,
      requestedAmountMinor: budget.requestedAmountMinor,
    },
  });

  return {
    id: application.id,
    status: application.status,
    attempt: application.attempt,
    reference: application.reference,
    submittedAt: application.submittedAt,
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
    opportunity: brief,
    ownerType: application.ownerOrganisationId ? "organisation" : "individual",
    organisationId: application.ownerOrganisationId,
    eligibility: application.eligibilityAssessmentId
      ? {
          id: application.eligibilityAssessmentId,
          outcome: await assessmentOutcome(db, application.eligibilityAssessmentId),
        }
      : null,
    readiness: application.readinessAssessmentId
      ? {
          id: application.readinessAssessmentId,
          outcome: await readinessOutcome(db, application.readinessAssessmentId),
        }
      : null,
    checklist,
    checklistSummary: checklistSummary(checklist),
    history: historyRows.map((row) => ({
      id: row.id,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      actorCapability: row.actorCapability,
      note: row.note,
      createdAt: row.createdAt,
    })),
    questions,
    budget,
    tasks: taskRows.map((task) => ({
      id: task.id,
      kind: task.kind,
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      dueAt: task.dueAt,
      dueSource: task.dueSource,
      completedAt: task.completedAt,
    })),
    allowedTransitions: transitionOptions(application.status),
    requiredDocuments,
  };
}

function transitionOptions(status: ApplicationStatus): readonly ApplicationStatus[] {
  const options = new Set<ApplicationStatus>();
  for (const candidate of [
    "draft",
    "preparing",
    "ready_to_submit",
    "withdrawn",
    "submitted",
  ] as const) {
    if (canTransition(status, candidate, "applicant")) options.add(candidate);
  }
  return [...options];
}

async function assessmentOutcome(db: Database, assessmentId: string): Promise<string> {
  const [row] = await db.execute<{ outcome: string }>(
    sql`select outcome from eligibility_assessments where id = ${assessmentId} limit 1`,
  );
  return row?.outcome ?? "insufficient_information";
}

async function readinessOutcome(db: Database, assessmentId: string): Promise<string> {
  const [row] = await db.execute<{ outcome: string }>(
    sql`select outcome from readiness_assessments where id = ${assessmentId} limit 1`,
  );
  return row?.outcome ?? "not_started";
}

async function readinessRequirements(
  db: Database,
  assessmentId: string,
): Promise<
  readonly {
    code: string;
    name: string;
    mandatory: boolean;
    status: "missing" | "provided" | "not_applicable" | "needs_review";
    explanation: string;
  }[]
> {
  const rows = await db.execute<{
    code: string;
    name: string;
    mandatory: boolean;
    status: "missing" | "provided" | "not_applicable" | "needs_review";
    explanation: string;
  }>(sql`select code, name, mandatory, status, explanation
        from readiness_assessment_requirements
        where assessment_id = ${assessmentId}
        order by sort_order`);
  return rows;
}

export interface TransitionInput {
  readonly applicationId: string;
  readonly toStatus: ApplicationStatus;
  readonly note?: string | null;
  readonly actor?: TransitionActor;
}

/** Applicant-driven status change. Reviewer decisions live in `review.ts`. */
export async function transitionApplication(
  db: Database,
  actor: Actor,
  input: TransitionInput,
): Promise<ApplicationSummary> {
  const permission = input.toStatus === "submitted" ? "submit" : "modify";
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    permission,
  );
  assertApplicantMayEdit(application);
  assertTransitionOrConflict(application.status, input.toStatus, "applicant");

  if (input.toStatus === "submitted") {
    throw new AppError(
      "Submitting an application requires an explicit confirmation. Use the submit action.",
      { code: "CONFLICT" },
    );
  }

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(applications)
      .set({ status: input.toStatus, updatedAt: new Date() })
      .where(eq(applications.id, input.applicationId))
      .returning();

    if (!row) throw new AppError("Application not found.", { code: "NOT_FOUND" });

    await tx.insert(applicationStatusHistory).values({
      applicationId: input.applicationId,
      fromStatus: application.status,
      toStatus: input.toStatus,
      actorType: "user",
      actorUserId: actor.userId,
      actorCapability: "applicant",
      note: input.note ?? null,
    });

    await recordAuditEvent(tx, {
      eventType: "application.status_changed",
      entityType: "application",
      entityId: input.applicationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { from: application.status, to: input.toStatus },
    });

    return row;
  });

  return {
    id: updated.id,
    status: updated.status,
    attempt: updated.attempt,
    reference: updated.reference,
    submittedAt: updated.submittedAt,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    opportunity: await loadOpportunityBrief(db, updated.opportunityId),
  };
}

/**
 * Submission. The applicant states that they submitted to the funder; the
 * record keeps who said it and when. Nothing here contacts a funder, and no
 * checklist completion can stand in for this call.
 */
export async function submitApplication(
  db: Database,
  actor: Actor,
  input: { readonly applicationId: string; readonly reference?: string | null },
): Promise<ApplicationSummary> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "submit",
  );
  assertApplicantMayEdit(application);

  if (application.status === "submitted") {
    throw new AppError("This application is already recorded as submitted.", {
      code: "CONFLICT",
    });
  }
  assertTransitionOrConflict(application.status, "submitted", "applicant");

  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(applications)
      .set({
        status: "submitted",
        submittedAt: now,
        submittedByUserId: actor.userId,
        reference: input.reference ?? application.reference,
        updatedAt: now,
      })
      .where(eq(applications.id, input.applicationId))
      .returning();

    if (!row) throw new AppError("Application not found.", { code: "NOT_FOUND" });

    await tx.insert(applicationStatusHistory).values({
      applicationId: input.applicationId,
      fromStatus: application.status,
      toStatus: "submitted",
      actorType: "user",
      actorUserId: actor.userId,
      actorCapability: "applicant",
      note: "applicant confirmed they submitted the application",
    });

    await recordAuditEvent(tx, {
      eventType: "application.submitted",
      entityType: "application",
      entityId: input.applicationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { reference: input.reference ?? null },
    });

    return row;
  });

  return {
    id: updated.id,
    status: updated.status,
    attempt: updated.attempt,
    reference: updated.reference,
    submittedAt: updated.submittedAt,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    opportunity: await loadOpportunityBrief(db, updated.opportunityId),
  };
}

export async function updateApplicationReference(
  db: Database,
  actor: Actor,
  input: { readonly applicationId: string; readonly reference: string | null },
): Promise<void> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "modify",
  );
  assertApplicantMayEdit(application);

  await db
    .update(applications)
    .set({ reference: input.reference, updatedAt: new Date() })
    .where(eq(applications.id, input.applicationId));
}
