/**
 * Organisation review services.
 *
 * An internal review belongs to the organisation that owns the application. It is
 * never the applicant's record of what a funder decided, and completing one writes
 * nothing to `applications`. Every entry point starts from the session actor and
 * re-reads the membership and the assignment from the database.
 */
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationReviewAssessments,
  applicationReviewComments,
  applicationReviewers,
  applicationReviews,
  applicationChecklistItems,
  applications,
  documents,
  fundingProviders,
  opportunities,
  organisationMembers,
  reviewCriteria,
  users,
  type Application,
  type ApplicationReview,
} from '@/server/db/schema';
import type {
  ApplicationStatus,
  OrganisationMemberRole,
  ReviewAssessmentVerdict,
  ReviewCommentKind,
  ReviewRecommendation,
  ReviewState,
} from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  AuthorisationError,
  canOrganisation,
  getOrganisationRole,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { notify, notifyMany, NOTIFICATION_TYPES } from '@/modules/notifications/in-app';
import { findAccessibleApplication } from '@/modules/workspace/applications';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import {
  allowedReviewStates,
  canViewComment,
  planReviewTransition,
  REVIEW_RECOMMENDATION_LABELS,
  REVIEW_STATE_LABELS,
} from './state';
import { computeReviewScores, type ReviewScores, type ScoringCriterion } from './scoring';

const DUPLICATE_KEY = '23505';

export type ReviewOutcome =
  { ok: true; reviewId?: string; notice?: string } | { ok: false; code: string; message: string };

type AccessContext = {
  application: Application;
  organisationId: string;
  role: OrganisationMemberRole;
  canManageApplications: boolean;
  canReadInternal: boolean;
  canManageReviews: boolean;
  isAssigned: boolean;
  isApplicant: boolean;
};

function forbidden(): { ok: false; code: string; message: string } {
  return {
    ok: false,
    code: 'forbidden',
    message: 'You do not have permission to perform this action.',
  };
}

function notFound(): { ok: false; code: string; message: string } {
  return { ok: false, code: 'not_found', message: 'Application not found.' };
}

async function activeReviewerIds(db: AppDatabase, reviewId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: applicationReviewers.userId })
    .from(applicationReviewers)
    .where(
      and(eq(applicationReviewers.reviewId, reviewId), isNull(applicationReviewers.removedAt)),
    );
  return rows.map((row) => row.userId);
}

/** Active organisation members whose role carries the permission. */
async function memberIdsWithPermission(
  db: AppDatabase,
  organisationId: string,
  permission: 'org.applications.manage' | 'org.reviews.read',
): Promise<string[]> {
  const rows = await db
    .select({ userId: organisationMembers.userId, role: organisationMembers.role })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, organisationId),
        eq(organisationMembers.status, 'active'),
      ),
    );

  return rows.filter((row) => canOrganisation(row.role, permission)).map((row) => row.userId);
}

async function isAssignedReviewer(
  db: AppDatabase,
  actor: Actor,
  applicationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: applicationReviewers.id })
    .from(applicationReviewers)
    .innerJoin(applicationReviews, eq(applicationReviews.id, applicationReviewers.reviewId))
    .where(
      and(
        eq(applicationReviews.applicationId, applicationId),
        eq(applicationReviewers.userId, actor.userId),
        isNull(applicationReviewers.removedAt),
      ),
    )
    .limit(1);

  return Boolean(row);
}

/**
 * Resolves what the actor may do with this application's review. Personal
 * applications have no organisation review, so they resolve to null.
 */
async function loadContext(
  db: AppDatabase,
  actor: Actor,
  applicationId: string,
): Promise<AccessContext | null> {
  const accessible = await findAccessibleApplication(db, actor, applicationId);
  if (!accessible || !accessible.application.organisationId) return null;

  const organisationId = accessible.application.organisationId;
  const role = getOrganisationRole(actor, organisationId);
  if (!role || !isActiveOrganisationMember(actor, organisationId)) return null;

  return {
    application: accessible.application,
    organisationId,
    role,
    canManageApplications: canOrganisation(role, 'org.applications.manage'),
    // An assigned reviewer reads the internal record of that application only.
    canReadInternal: canOrganisation(role, 'org.applications.read') || accessible.viaAssignment,
    canManageReviews: canOrganisation(role, 'org.reviews.manage'),
    isAssigned: accessible.viaAssignment,
    isApplicant: accessible.application.applicantUserId === actor.userId,
  };
}

async function ensureReview(
  db: AppDatabase,
  input: { applicationId: string; organisationId: string; now: Date },
): Promise<ApplicationReview> {
  const [existing] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, input.applicationId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(applicationReviews)
    .values({
      applicationId: input.applicationId,
      organisationId: input.organisationId,
      state: 'assigned',
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning();

  if (created) return created;

  // A concurrent request created it first; read the winner.
  const [raced] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, input.applicationId))
    .limit(1);
  if (!raced) throw new Error('review row was not created');
  return raced;
}

async function transitionState(
  db: AppDatabase,
  input: {
    review: ApplicationReview;
    to: ReviewState;
    recommendation: ReviewRecommendation | null;
    summary?: string | null;
    actorUserId: string;
    now: Date;
  },
): Promise<{ ok: true; changed: boolean } | { ok: false; code: string; message: string }> {
  const [reviewerCount] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(applicationReviewers)
    .where(
      and(
        eq(applicationReviewers.reviewId, input.review.id),
        isNull(applicationReviewers.removedAt),
      ),
    );

  const [assessmentCount] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(applicationReviewAssessments)
    .where(eq(applicationReviewAssessments.reviewId, input.review.id));

  const plan = planReviewTransition({
    from: input.review.state,
    to: input.to,
    hasActiveReviewer: Number(reviewerCount?.total ?? 0) > 0,
    assessmentCount: Number(assessmentCount?.total ?? 0),
    recommendation: input.recommendation,
    startedAt: input.review.startedAt,
    completedAt: input.review.completedAt,
    now: input.now,
  });

  if (!plan.ok) return plan;

  const changed =
    plan.state !== input.review.state ||
    plan.recommendation !== input.review.recommendation ||
    (input.summary !== undefined && input.summary !== input.review.summary);

  if (!changed) return { ok: true, changed: false };

  await db
    .update(applicationReviews)
    .set({
      state: plan.state,
      recommendation: plan.recommendation,
      startedAt: plan.startedAt,
      completedAt: plan.completedAt,
      completedByUserId: plan.state === 'completed' ? input.actorUserId : null,
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      updatedAt: input.now,
    })
    .where(eq(applicationReviews.id, input.review.id));

  return { ok: true, changed: true };
}

// ---------------------------------------------------------------------------
// Criteria
// ---------------------------------------------------------------------------

export type CriterionRow = {
  id: string;
  title: string;
  description: string | null;
  isRequired: boolean;
  weight: number;
  sortOrder: number;
  archivedAt: Date | null;
};

export async function listCriteria(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; includeArchived?: boolean },
): Promise<CriterionRow[]> {
  try {
    assertOrgPermission(input.actor, input.organisationId, 'org.reviews.read');

    return await db
      .select({
        id: reviewCriteria.id,
        title: reviewCriteria.title,
        description: reviewCriteria.description,
        isRequired: reviewCriteria.isRequired,
        weight: reviewCriteria.weight,
        sortOrder: reviewCriteria.sortOrder,
        archivedAt: reviewCriteria.archivedAt,
      })
      .from(reviewCriteria)
      .where(
        and(
          eq(reviewCriteria.organisationId, input.organisationId),
          ...(input.includeArchived ? [] : [isNull(reviewCriteria.archivedAt)]),
        ),
      )
      .orderBy(asc(reviewCriteria.sortOrder), asc(reviewCriteria.title));
  } catch (error) {
    if (error instanceof AuthorisationError) return [];
    throw error;
  }
}

function assertOrgPermission(
  actor: Actor,
  organisationId: string,
  permission: 'org.reviews.read' | 'org.reviews.manage',
): void {
  const role = getOrganisationRole(actor, organisationId);
  if (!role || !isActiveOrganisationMember(actor, organisationId)) {
    throw new AuthorisationError();
  }
  if (!canOrganisation(role, permission)) throw new AuthorisationError();
}

export async function createCriterion(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    title: string;
    description: string | null;
    isRequired: boolean;
    weight: number;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  try {
    assertOrgPermission(input.actor, input.organisationId, 'org.reviews.manage');
  } catch {
    return forbidden();
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.reviewWrite, input.actor.userId, { now });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const [last] = await db
    .select({ sortOrder: reviewCriteria.sortOrder })
    .from(reviewCriteria)
    .where(eq(reviewCriteria.organisationId, input.organisationId))
    .orderBy(desc(reviewCriteria.sortOrder))
    .limit(1);

  try {
    const [created] = await db
      .insert(reviewCriteria)
      .values({
        organisationId: input.organisationId,
        title: input.title,
        description: input.description,
        isRequired: input.isRequired,
        weight: input.weight,
        sortOrder: (last?.sortOrder ?? 0) + 1,
        createdByUserId: input.actor.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: reviewCriteria.id });

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'review.criterion_created',
      entityType: 'organisation',
      entityId: input.organisationId,
      organisationId: input.organisationId,
      ipHash: input.ipHash ?? null,
      metadata: { criterionId: created?.id ?? null, weight: input.weight },
    });

    return { ok: true, notice: 'Criterion added.' };
  } catch (error) {
    if ((error as { code?: string }).code === DUPLICATE_KEY) {
      return {
        ok: false,
        code: 'duplicate',
        message: 'A criterion with that title already exists.',
      };
    }
    throw error;
  }
}

export async function updateCriterion(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    criterionId: string;
    title: string;
    description: string | null;
    isRequired: boolean;
    weight: number;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  try {
    assertOrgPermission(input.actor, input.organisationId, 'org.reviews.manage');
  } catch {
    return forbidden();
  }

  const [existing] = await db
    .select({ id: reviewCriteria.id })
    .from(reviewCriteria)
    .where(
      and(
        eq(reviewCriteria.id, input.criterionId),
        eq(reviewCriteria.organisationId, input.organisationId),
      ),
    )
    .limit(1);

  if (!existing) return { ok: false, code: 'not_found', message: 'Criterion not found.' };

  try {
    await db
      .update(reviewCriteria)
      .set({
        title: input.title,
        description: input.description,
        isRequired: input.isRequired,
        weight: input.weight,
        updatedAt: now,
      })
      .where(eq(reviewCriteria.id, existing.id));
  } catch (error) {
    if ((error as { code?: string }).code === DUPLICATE_KEY) {
      return {
        ok: false,
        code: 'duplicate',
        message: 'A criterion with that title already exists.',
      };
    }
    throw error;
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.criterion_updated',
    entityType: 'organisation',
    entityId: input.organisationId,
    organisationId: input.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { criterionId: existing.id, weight: input.weight },
  });

  return { ok: true, notice: 'Criterion saved.' };
}

/** Archiving keeps the assessments that reference the criterion. */
export async function archiveCriterion(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    criterionId: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  try {
    assertOrgPermission(input.actor, input.organisationId, 'org.reviews.manage');
  } catch {
    return forbidden();
  }

  const rows = await db
    .update(reviewCriteria)
    .set({ archivedAt: now, updatedAt: now })
    .where(
      and(
        eq(reviewCriteria.id, input.criterionId),
        eq(reviewCriteria.organisationId, input.organisationId),
        isNull(reviewCriteria.archivedAt),
      ),
    )
    .returning({ id: reviewCriteria.id });

  if (rows.length === 0) return { ok: false, code: 'not_found', message: 'Criterion not found.' };

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.criterion_archived',
    entityType: 'organisation',
    entityId: input.organisationId,
    organisationId: input.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { criterionId: input.criterionId },
  });

  return { ok: true, notice: 'Criterion archived. Past assessments are kept.' };
}

// ---------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------

export async function assignReviewer(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    reviewerUserId: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();
  if (!context.canManageReviews) return forbidden();

  const limit = await consumeRateLimit(db, RATE_LIMITS.reviewWrite, input.actor.userId, { now });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const [member] = await db
    .select({ role: organisationMembers.role, status: organisationMembers.status })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, context.organisationId),
        eq(organisationMembers.userId, input.reviewerUserId),
      ),
    )
    .limit(1);

  if (!member || member.status !== 'active') {
    return {
      ok: false,
      code: 'not_member',
      message: 'That person is not an active member of this organisation.',
    };
  }
  if (!canOrganisation(member.role, 'org.reviews.read')) {
    return {
      ok: false,
      code: 'role_cannot_review',
      message:
        'That member’s role cannot review applications. Change their role to reviewer or above first.',
    };
  }

  const review = await ensureReview(db, {
    applicationId: context.application.id,
    organisationId: context.organisationId,
    now,
  });

  if (review.state === 'completed') {
    return {
      ok: false,
      code: 'review_completed',
      message: 'Reopen the review before assigning another reviewer.',
    };
  }

  try {
    await db.insert(applicationReviewers).values({
      reviewId: review.id,
      userId: input.reviewerUserId,
      assignedByUserId: input.actor.userId,
      assignedAt: now,
    });
  } catch (error) {
    if ((error as { code?: string }).code === DUPLICATE_KEY) {
      return { ok: true, reviewId: review.id, notice: 'That reviewer is already assigned.' };
    }
    throw error;
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.reviewer_assigned',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id, reviewerUserId: input.reviewerUserId },
  });

  await notify(db, {
    userId: input.reviewerUserId,
    type: NOTIFICATION_TYPES.reviewerAssigned,
    title: 'You were assigned to review an application',
    body: 'Open the organisation review queue to see what needs assessing.',
    entityType: 'application',
    entityId: context.application.id,
    now,
  });

  return { ok: true, reviewId: review.id, notice: 'Reviewer assigned.' };
}

export async function removeReviewer(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    reviewerUserId: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();
  if (!context.canManageReviews) return forbidden();

  const [review] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, context.application.id))
    .limit(1);
  if (!review) return { ok: false, code: 'not_found', message: 'No review has been started.' };

  const rows = await db
    .update(applicationReviewers)
    .set({ removedAt: now })
    .where(
      and(
        eq(applicationReviewers.reviewId, review.id),
        eq(applicationReviewers.userId, input.reviewerUserId),
        isNull(applicationReviewers.removedAt),
      ),
    )
    .returning({ id: applicationReviewers.id });

  if (rows.length === 0) {
    return { ok: false, code: 'not_found', message: 'That reviewer is not assigned.' };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.reviewer_removed',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id, reviewerUserId: input.reviewerUserId },
  });

  await notify(db, {
    userId: input.reviewerUserId,
    type: NOTIFICATION_TYPES.reviewerRemoved,
    title: 'You are no longer reviewing an application',
    body: 'An organisation administrator removed your review assignment.',
    entityType: 'application',
    entityId: context.application.id,
    now,
  });

  return { ok: true, reviewId: review.id, notice: 'Reviewer removed. Their assessments are kept.' };
}

// ---------------------------------------------------------------------------
// Assessment and comments
// ---------------------------------------------------------------------------

export async function saveAssessment(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    criterionId: string;
    verdict: ReviewAssessmentVerdict;
    note: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();

  const assigned =
    context.isAssigned || (await isAssignedReviewer(db, input.actor, context.application.id));
  if (!assigned) {
    return {
      ok: false,
      code: 'not_assigned',
      message: 'Only a reviewer assigned to this application can record an assessment.',
    };
  }

  const [review] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, context.application.id))
    .limit(1);
  if (!review) return { ok: false, code: 'not_found', message: 'No review has been started.' };
  if (review.state === 'completed') {
    return { ok: false, code: 'review_completed', message: 'This review is completed.' };
  }

  const [criterion] = await db
    .select({ id: reviewCriteria.id })
    .from(reviewCriteria)
    .where(
      and(
        eq(reviewCriteria.id, input.criterionId),
        eq(reviewCriteria.organisationId, context.organisationId),
        isNull(reviewCriteria.archivedAt),
      ),
    )
    .limit(1);
  if (!criterion) return { ok: false, code: 'not_found', message: 'Criterion not found.' };

  await db
    .insert(applicationReviewAssessments)
    .values({
      reviewId: review.id,
      reviewerUserId: input.actor.userId,
      criterionId: criterion.id,
      verdict: input.verdict,
      note: input.note,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        applicationReviewAssessments.reviewId,
        applicationReviewAssessments.reviewerUserId,
        applicationReviewAssessments.criterionId,
      ],
      set: { verdict: input.verdict, note: input.note, updatedAt: now },
    });

  // The first assessment starts the review; later ones leave the state alone.
  if (review.state === 'assigned') {
    await transitionState(db, {
      review,
      to: 'in_review',
      recommendation: null,
      actorUserId: input.actor.userId,
      now,
    });
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.assessment_saved',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id, criterionId: criterion.id, verdict: input.verdict },
  });

  return { ok: true, reviewId: review.id, notice: 'Assessment saved.' };
}

export async function addInternalNote(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    body: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();
  if (!context.canReadInternal) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Internal notes are for organisation reviewers and managers only.',
    };
  }

  const review = await ensureReview(db, {
    applicationId: context.application.id,
    organisationId: context.organisationId,
    now,
  });

  await db.insert(applicationReviewComments).values({
    reviewId: review.id,
    authorUserId: input.actor.userId,
    kind: 'note' satisfies ReviewCommentKind,
    visibility: 'internal',
    body: input.body,
    createdAt: now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.note_added',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id },
  });

  return { ok: true, reviewId: review.id, notice: 'Internal note added.' };
}

export async function requestInformation(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    body: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();

  const assigned =
    context.isAssigned || (await isAssignedReviewer(db, input.actor, context.application.id));
  if (!context.canManageApplications && !assigned) return forbidden();

  const review = await ensureReview(db, {
    applicationId: context.application.id,
    organisationId: context.organisationId,
    now,
  });

  if (review.state === 'completed') {
    return {
      ok: false,
      code: 'review_completed',
      message: 'Reopen the review before asking the applicant for more information.',
    };
  }

  await db.insert(applicationReviewComments).values({
    reviewId: review.id,
    authorUserId: input.actor.userId,
    kind: 'info_request',
    visibility: 'shared',
    body: input.body,
    createdAt: now,
  });

  await transitionState(db, {
    review,
    to: 'info_requested',
    recommendation: null,
    actorUserId: input.actor.userId,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.information_requested',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id },
  });

  await notify(db, {
    userId: context.application.applicantUserId,
    type: NOTIFICATION_TYPES.informationRequested,
    title: 'The organisation asked for more information',
    body: 'Open the application to read the request and reply.',
    entityType: 'application',
    entityId: context.application.id,
    now,
  });

  return {
    ok: true,
    reviewId: review.id,
    notice: 'Information requested. The applicant was notified.',
  };
}

export async function respondToInformationRequest(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    parentId: string;
    body: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId);
  if (!accessible || !accessible.application.organisationId) return notFound();
  if (accessible.application.applicantUserId !== input.actor.userId) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Only the applicant can reply to an information request.',
    };
  }

  const [review] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, accessible.application.id))
    .limit(1);
  if (!review) return { ok: false, code: 'not_found', message: 'No review has been started.' };

  const [parent] = await db
    .select({
      id: applicationReviewComments.id,
      kind: applicationReviewComments.kind,
      visibility: applicationReviewComments.visibility,
    })
    .from(applicationReviewComments)
    .where(
      and(
        eq(applicationReviewComments.id, input.parentId),
        eq(applicationReviewComments.reviewId, review.id),
      ),
    )
    .limit(1);

  if (!parent || parent.kind !== 'info_request' || parent.visibility !== 'shared') {
    return {
      ok: false,
      code: 'invalid_parent',
      message: 'Reply to an information request from the organisation.',
    };
  }

  await db.transaction(async (tx) => {
    await tx.insert(applicationReviewComments).values({
      reviewId: review.id,
      authorUserId: input.actor.userId,
      kind: 'response',
      visibility: 'shared',
      body: input.body,
      parentId: parent.id,
      createdAt: now,
    });

    await tx
      .update(applicationReviewComments)
      .set({ resolvedAt: now })
      .where(
        and(
          eq(applicationReviewComments.id, parent.id),
          isNull(applicationReviewComments.resolvedAt),
        ),
      );

    if (review.state === 'info_requested') {
      await tx
        .update(applicationReviews)
        .set({ state: 'in_review', updatedAt: now })
        .where(eq(applicationReviews.id, review.id));
    }
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.information_provided',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id, requestId: parent.id },
  });

  const recipients = [
    ...(await activeReviewerIds(db, review.id)),
    ...(await memberIdsWithPermission(
      db,
      accessible.application.organisationId,
      'org.applications.manage',
    )),
  ];

  await notifyMany(db, recipients, {
    type: NOTIFICATION_TYPES.informationProvided,
    title: 'The applicant replied to an information request',
    body: 'Open the review to read the reply.',
    entityType: 'application',
    entityId: accessible.application.id,
    excludeUserId: input.actor.userId,
    now,
  });

  return { ok: true, reviewId: review.id, notice: 'Reply sent to the organisation.' };
}

export async function completeReview(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    recommendation: ReviewRecommendation;
    summary: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();
  if (!context.canManageReviews) return forbidden();

  const [review] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, context.application.id))
    .limit(1);
  if (!review) return { ok: false, code: 'not_found', message: 'No review has been started.' };

  // Every required criterion must have been assessed before a review can close.
  const criteriaRows = await db
    .select({
      id: reviewCriteria.id,
      title: reviewCriteria.title,
      weight: reviewCriteria.weight,
      isRequired: reviewCriteria.isRequired,
    })
    .from(reviewCriteria)
    .where(
      and(
        eq(reviewCriteria.organisationId, context.organisationId),
        isNull(reviewCriteria.archivedAt),
      ),
    );
  const assessmentRows = await db
    .select({
      criterionId: applicationReviewAssessments.criterionId,
      reviewerUserId: applicationReviewAssessments.reviewerUserId,
      verdict: applicationReviewAssessments.verdict,
    })
    .from(applicationReviewAssessments)
    .where(eq(applicationReviewAssessments.reviewId, review.id));
  const completeness = computeReviewScores({
    criteria: criteriaRows,
    assessments: assessmentRows,
  });
  if (!completeness.complete) {
    return {
      ok: false,
      code: 'incomplete',
      message:
        completeness.coverage.unassessedRequired.length > 0
          ? `Assess the remaining required criteria first: ${completeness.coverage.unassessedRequired.join(', ')}.`
          : 'At least one reviewer must assess every required criterion before the review can be completed.',
    };
  }

  const result = await transitionState(db, {
    review,
    to: 'completed',
    recommendation: input.recommendation,
    summary: input.summary,
    actorUserId: input.actor.userId,
    now,
  });
  if (!result.ok) return result;

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.completed',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id, recommendation: input.recommendation },
  });

  await notifyMany(db, await activeReviewerIds(db, review.id), {
    type: NOTIFICATION_TYPES.reviewCompleted,
    title: 'An internal review you worked on was completed',
    body: `Internal recommendation: ${REVIEW_RECOMMENDATION_LABELS[input.recommendation]}.`,
    entityType: 'application',
    entityId: context.application.id,
    excludeUserId: input.actor.userId,
    now,
  });

  return {
    ok: true,
    reviewId: review.id,
    notice:
      'Review completed. This is an internal recommendation; nothing was sent to the provider.',
  };
}

export async function reopenReview(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; ipHash?: string | null; now?: Date },
): Promise<ReviewOutcome> {
  const now = input.now ?? new Date();
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return notFound();
  if (!context.canManageReviews) return forbidden();

  const [review] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, context.application.id))
    .limit(1);
  if (!review) return { ok: false, code: 'not_found', message: 'No review has been started.' };
  if (review.state !== 'completed') {
    return { ok: false, code: 'invalid_transition', message: 'This review is not completed.' };
  }

  await db
    .update(applicationReviews)
    .set({
      state: 'in_review',
      recommendation: null,
      completedAt: null,
      completedByUserId: null,
      updatedAt: now,
    })
    .where(eq(applicationReviews.id, review.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'review.reopened',
    entityType: 'application',
    entityId: context.application.id,
    organisationId: context.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { reviewId: review.id, previousRecommendation: review.recommendation },
  });

  return { ok: true, reviewId: review.id, notice: 'Review reopened.' };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type ReviewQueueRow = {
  applicationId: string;
  applicationTitle: string;
  opportunitySlug: string;
  providerName: string | null;
  applicationStatus: ApplicationStatus;
  reviewState: ReviewState | null;
  reviewUpdatedAt: Date | null;
  reviewerNames: string[];
  assignedToMe: boolean;
};

/** The organisation review queue. A reviewer sees only their own assignments. */
export async function listReviewQueue(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    state?: ReviewState | 'all';
    assignedToMe?: boolean;
  },
): Promise<ReviewQueueRow[]> {
  const role = getOrganisationRole(input.actor, input.organisationId);
  if (!role || !isActiveOrganisationMember(input.actor, input.organisationId)) {
    throw new AuthorisationError();
  }
  if (!canOrganisation(role, 'org.reviews.read')) throw new AuthorisationError();

  const scopedToSelf = input.assignedToMe ?? !canOrganisation(role, 'org.applications.read');

  const rows = await db
    .select({
      applicationId: applications.id,
      applicationTitle: opportunities.title,
      opportunitySlug: opportunities.slug,
      providerName: fundingProviders.name,
      applicationStatus: applications.status,
      reviewState: applicationReviews.state,
      reviewUpdatedAt: applicationReviews.updatedAt,
    })
    .from(applications)
    .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(applicationReviews, eq(applicationReviews.applicationId, applications.id))
    .where(
      and(
        eq(applications.organisationId, input.organisationId),
        isNull(applications.deletedAt),
        ne(applications.status, 'archived'),
        ...(input.state && input.state !== 'all' && input.state !== undefined
          ? [eq(applicationReviews.state, input.state)]
          : []),
        ...(scopedToSelf
          ? [
              sql`exists (
                select 1 from ${applicationReviewers}
                where ${applicationReviewers.reviewId} = ${applicationReviews.id}
                  and ${applicationReviewers.userId} = ${input.actor.userId}
                  and ${applicationReviewers.removedAt} is null
              )`,
            ]
          : []),
      ),
    )
    .orderBy(desc(applicationReviews.updatedAt), desc(applications.updatedAt));

  const reviewIds = rows
    .map((row) => row.applicationId)
    .filter((id): id is string => typeof id === 'string');

  const assignments =
    reviewIds.length > 0
      ? await db
          .select({
            applicationId: applicationReviews.applicationId,
            userId: applicationReviewers.userId,
            displayName: users.displayName,
          })
          .from(applicationReviewers)
          .innerJoin(applicationReviews, eq(applicationReviews.id, applicationReviewers.reviewId))
          .innerJoin(users, eq(users.id, applicationReviewers.userId))
          .where(
            and(
              inArray(applicationReviews.applicationId, reviewIds),
              isNull(applicationReviewers.removedAt),
            ),
          )
      : [];

  return rows.map((row) => {
    const own = assignments.filter((assignment) => assignment.applicationId === row.applicationId);
    return {
      ...row,
      reviewerNames: own.map((assignment) => assignment.displayName),
      assignedToMe: own.some((assignment) => assignment.userId === input.actor.userId),
    };
  });
}

/** Review state per application, for list pages that already checked access. */
export async function reviewStatesFor(
  db: AppDatabase,
  applicationIds: readonly string[],
): Promise<Map<string, ReviewState>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await db
    .select({ applicationId: applicationReviews.applicationId, state: applicationReviews.state })
    .from(applicationReviews)
    .where(inArray(applicationReviews.applicationId, [...applicationIds]));
  return new Map(rows.map((row) => [row.applicationId, row.state]));
}

export type ReviewCommentView = {
  id: string;
  kind: ReviewCommentKind;
  visibility: 'internal' | 'shared';
  body: string;
  parentId: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  authorUserId: string | null;
  authorName: string | null;
};

export type ReviewDetail = {
  application: Application;
  organisationId: string;
  opportunityTitle: string;
  opportunitySlug: string;
  providerName: string | null;
  applicationStatusLabel: string;
  canManageApplications: boolean;
  canManageReviews: boolean;
  canReadInternal: boolean;
  isAssigned: boolean;
  isApplicant: boolean;
  viewer: 'applicant' | 'internal';
  review: {
    id: string;
    state: ReviewState;
    stateLabel: string;
    recommendation: ReviewRecommendation | null;
    recommendationLabel: string | null;
    summary: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    updatedAt: Date;
  } | null;
  criteria: CriterionRow[];
  reviewers: {
    userId: string;
    displayName: string;
    assignedAt: Date;
    removedAt: Date | null;
    note: string | null;
    submittedAt: Date | null;
    isCurrentUser: boolean;
  }[];
  assessments: {
    criterionId: string;
    reviewerUserId: string;
    reviewerName: string;
    verdict: ReviewAssessmentVerdict;
    note: string | null;
    updatedAt: Date;
  }[];
  comments: ReviewCommentView[];
  scores: ReviewScores;
  availableStates: ReviewState[];
  assignableMembers: { userId: string; displayName: string; role: OrganisationMemberRole }[];
  checklistProgress: { done: number; total: number };
  documentCount: number;
};

export async function loadReviewDetail(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string },
): Promise<ReviewDetail | null> {
  const context = await loadContext(db, input.actor, input.applicationId);
  if (!context) return null;

  const viewer: 'applicant' | 'internal' =
    context.isApplicant && !context.canReadInternal ? 'applicant' : 'internal';

  const [applicationRow] = await db
    .select({
      application: applications,
      opportunityTitle: opportunities.title,
      opportunitySlug: opportunities.slug,
      providerName: fundingProviders.name,
    })
    .from(applications)
    .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .where(eq(applications.id, context.application.id))
    .limit(1);

  if (!applicationRow) return null;

  const [review] = await db
    .select()
    .from(applicationReviews)
    .where(eq(applicationReviews.applicationId, context.application.id))
    .limit(1);

  const criteria = await db
    .select({
      id: reviewCriteria.id,
      title: reviewCriteria.title,
      description: reviewCriteria.description,
      isRequired: reviewCriteria.isRequired,
      weight: reviewCriteria.weight,
      sortOrder: reviewCriteria.sortOrder,
      archivedAt: reviewCriteria.archivedAt,
    })
    .from(reviewCriteria)
    .where(
      and(
        eq(reviewCriteria.organisationId, context.organisationId),
        isNull(reviewCriteria.archivedAt),
      ),
    )
    .orderBy(asc(reviewCriteria.sortOrder), asc(reviewCriteria.title));

  const reviewerRows = review
    ? await db
        .select({
          userId: applicationReviewers.userId,
          displayName: users.displayName,
          assignedAt: applicationReviewers.assignedAt,
          removedAt: applicationReviewers.removedAt,
          note: applicationReviewers.note,
          submittedAt: applicationReviewers.submittedAt,
        })
        .from(applicationReviewers)
        .innerJoin(users, eq(users.id, applicationReviewers.userId))
        .where(eq(applicationReviewers.reviewId, review.id))
        .orderBy(asc(applicationReviewers.assignedAt))
    : [];

  const assessmentRows = review
    ? await db
        .select({
          criterionId: applicationReviewAssessments.criterionId,
          reviewerUserId: applicationReviewAssessments.reviewerUserId,
          reviewerName: users.displayName,
          verdict: applicationReviewAssessments.verdict,
          note: applicationReviewAssessments.note,
          updatedAt: applicationReviewAssessments.updatedAt,
        })
        .from(applicationReviewAssessments)
        .innerJoin(users, eq(users.id, applicationReviewAssessments.reviewerUserId))
        .where(eq(applicationReviewAssessments.reviewId, review.id))
        .orderBy(asc(applicationReviewAssessments.createdAt))
    : [];

  const commentRows = review
    ? await db
        .select({
          id: applicationReviewComments.id,
          kind: applicationReviewComments.kind,
          visibility: applicationReviewComments.visibility,
          body: applicationReviewComments.body,
          parentId: applicationReviewComments.parentId,
          resolvedAt: applicationReviewComments.resolvedAt,
          createdAt: applicationReviewComments.createdAt,
          authorUserId: applicationReviewComments.authorUserId,
          authorName: users.displayName,
        })
        .from(applicationReviewComments)
        .leftJoin(users, eq(users.id, applicationReviewComments.authorUserId))
        .where(eq(applicationReviewComments.reviewId, review.id))
        .orderBy(asc(applicationReviewComments.createdAt))
    : [];

  // The visibility filter is applied here, before the data reaches any component.
  const comments = commentRows.filter((comment) =>
    canViewComment(viewer, { kind: comment.kind, visibility: comment.visibility }),
  );

  const scoringCriteria: ScoringCriterion[] = criteria.map((criterion) => ({
    id: criterion.id,
    title: criterion.title,
    weight: criterion.weight,
    isRequired: criterion.isRequired,
  }));

  const scores = computeReviewScores({
    criteria: scoringCriteria,
    assessments: assessmentRows.map((assessment) => ({
      criterionId: assessment.criterionId,
      reviewerUserId: assessment.reviewerUserId,
      verdict: assessment.verdict,
    })),
  });

  const assignableMembers = context.canManageReviews
    ? (
        await db
          .select({
            userId: organisationMembers.userId,
            displayName: users.displayName,
            role: organisationMembers.role,
          })
          .from(organisationMembers)
          .innerJoin(users, eq(users.id, organisationMembers.userId))
          .where(
            and(
              eq(organisationMembers.organisationId, context.organisationId),
              eq(organisationMembers.status, 'active'),
            ),
          )
          .orderBy(asc(users.displayName))
      ).filter((member) => canOrganisation(member.role, 'org.reviews.read'))
    : [];

  const [checklistCounts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      done: sql<number>`count(*) filter (where ${applicationChecklistItems.isDone})::int`,
    })
    .from(applicationChecklistItems)
    .where(eq(applicationChecklistItems.applicationId, context.application.id));

  const [documentCount] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(documents)
    .where(
      and(
        eq(documents.applicationId, context.application.id),
        isNull(documents.deletedAt),
        eq(documents.status, 'stored'),
      ),
    );

  const activeAssignments = reviewerRows.filter((row) => row.removedAt === null);

  return {
    application: applicationRow.application,
    organisationId: context.organisationId,
    opportunityTitle: applicationRow.opportunityTitle,
    opportunitySlug: applicationRow.opportunitySlug,
    providerName: applicationRow.providerName,
    applicationStatusLabel:
      APPLICATION_STATUS_LABELS[
        applicationRow.application.status as keyof typeof APPLICATION_STATUS_LABELS
      ] ?? applicationRow.application.status,
    canManageApplications: context.canManageApplications,
    canManageReviews: context.canManageReviews,
    canReadInternal: context.canReadInternal,
    isAssigned:
      context.isAssigned || (await isAssignedReviewer(db, input.actor, context.application.id)),
    isApplicant: context.isApplicant,
    viewer,
    review: review
      ? {
          id: review.id,
          state: review.state,
          stateLabel: REVIEW_STATE_LABELS[review.state],
          recommendation: review.recommendation,
          recommendationLabel: review.recommendation
            ? REVIEW_RECOMMENDATION_LABELS[review.recommendation]
            : null,
          summary: review.summary,
          startedAt: review.startedAt,
          completedAt: review.completedAt,
          updatedAt: review.updatedAt,
        }
      : null,
    // An applicant sees the shared conversation and nothing else: no criteria, no
    // verdicts and no internal score.
    criteria: viewer === 'applicant' ? [] : criteria,
    reviewers: reviewerRows.map((row) => ({
      ...row,
      isCurrentUser: row.userId === input.actor.userId,
    })),
    assessments: viewer === 'applicant' ? [] : assessmentRows,
    comments,
    scores:
      viewer === 'applicant' ? computeReviewScores({ criteria: [], assessments: [] }) : scores,
    availableStates: review && context.canManageReviews ? allowedReviewStates(review.state) : [],
    assignableMembers: assignableMembers.filter(
      (member) => !activeAssignments.some((assignment) => assignment.userId === member.userId),
    ),
    checklistProgress: {
      done: Number(checklistCounts?.done ?? 0),
      total: Number(checklistCounts?.total ?? 0),
    },
    documentCount: Number(documentCount?.total ?? 0),
  };
}
