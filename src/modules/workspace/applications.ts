/**
 * Application workspace services.
 *
 * One application record per applicant scope and opportunity. The applicant owns
 * a personal application outright; an organisation application is read by roles
 * holding `org.applications.read` and written by roles holding
 * `org.applications.manage`. Every lookup starts from the session, and the
 * requested id is only ever used after that scope check.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationChecklistItems,
  applicationReviewers,
  applicationReviews,
  applications,
  documents,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  organisations,
  opportunitySources,
  applicantProfiles,
  type Application,
} from '@/server/db/schema';
import type { ApplicationStatus, EligibilityKind } from '@/server/db/schema/enums';
import { publicVisibilityConditions } from '@/modules/opportunities/repository';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  AuthorisationError,
  authorizeOrganisation,
  authorizePlatform,
  canOrganisation,
  getOrganisationRole,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { applicationAllowance, resolvePlanContexts } from '@/modules/billing/allowances';
import { countLiveUsage, withUsageLock } from '@/modules/billing/usage';
import { loadProfile } from '@/modules/profiles/service';
import { evaluateOpportunityBySlug, type MatchResult } from '@/modules/eligibility/recommend';
import {
  buildChecklistDrafts,
  computeProgress,
  detectRequirementDrift,
  missingRequirements,
  type ChecklistItemLike,
  type ChecklistProgress,
  type ChecklistRequirement,
  type RequirementDrift,
} from './checklist';
import { allowedNextStatuses, planStatusChange, type ApplicationStatusValue } from './status';

const DUPLICATE_KEY = '23505';

export type ApplicationRow = Application;

export type ApplicationScope = { organisationId: string | null };

export function scopeOf(application: ApplicationRow): ApplicationScope {
  return { organisationId: application.organisationId ?? null };
}

/** True when the user holds an active review assignment for this application. */
async function hasActiveReviewAssignment(
  db: AppDatabase,
  userId: string,
  applicationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: applicationReviewers.id })
    .from(applicationReviewers)
    .innerJoin(applicationReviews, eq(applicationReviews.id, applicationReviewers.reviewId))
    .where(
      and(
        eq(applicationReviews.applicationId, applicationId),
        eq(applicationReviewers.userId, userId),
        isNull(applicationReviewers.removedAt),
      ),
    )
    .limit(1);

  return Boolean(row);
}

/**
 * Loads an application only if the actor may read it, otherwise null. Callers
 * render a 404 for null, so an identifier from another account or organisation
 * reveals nothing — not even that the record exists.
 *
 * Organisation access has two levels. A role holding `org.applications.read`
 * reads every application in that organisation. A role holding only
 * `org.reviews.read` (the `reviewer` role) reads an application only while it
 * holds an active review assignment, and never gains manage rights from it.
 */
export async function findAccessibleApplication(
  db: AppDatabase,
  actor: Actor,
  applicationId: string,
  options: { permission?: 'read' | 'manage' } = {},
): Promise<{ application: ApplicationRow; canManage: boolean; viaAssignment: boolean } | null> {
  const [application] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, applicationId), isNull(applications.deletedAt)))
    .limit(1);

  if (!application) return null;

  if (!application.organisationId) {
    if (application.applicantUserId !== actor.userId) return null;
    return { application, canManage: true, viaAssignment: false };
  }

  const role = getOrganisationRole(actor, application.organisationId);
  if (!role || !isActiveOrganisationMember(actor, application.organisationId)) return null;

  if (!canOrganisation(role, 'org.applications.read')) {
    // The person who started the application can always read it while they remain
    // an active member, even if their role no longer includes the pipeline.
    if (application.applicantUserId === actor.userId) {
      if (options.permission === 'manage') return null;
      return { application, canManage: false, viaAssignment: false };
    }
    if (!canOrganisation(role, 'org.reviews.read')) return null;
    if (options.permission === 'manage') return null;
    const assigned = await hasActiveReviewAssignment(db, actor.userId, application.id);
    return assigned ? { application, canManage: false, viaAssignment: true } : null;
  }

  const canManage = canOrganisation(role, 'org.applications.manage');
  if (options.permission === 'manage' && !canManage) return null;

  return { application, canManage, viaAssignment: false };
}

export type CreateApplicationOutcome =
  | { ok: true; applicationId: string; duplicate: boolean }
  | {
      ok: false;
      code: 'no_profile' | 'not_found' | 'duplicate' | 'rate_limited' | 'invalid';
      message: string;
    }
  | {
      ok: false;
      code: 'limit_reached';
      message: string;
      used: number;
      limit: number;
      upgradeTo: string | null;
    };

function authoriseCreate(actor: Actor, organisationId: string | null): void {
  if (organisationId) {
    authorizeOrganisation(actor, organisationId, 'org.applications.manage');
    return;
  }
  // Personal applications are self-service: every signed-in account holds this,
  // and a role without it is refused rather than silently allowed.
  authorizePlatform(actor, 'self.applications.manage');
}

async function requirementsFor(
  db: AppDatabase,
  opportunityId: string,
): Promise<ChecklistRequirement[]> {
  const rows = await db
    .select({
      id: eligibilityRequirements.id,
      kind: eligibilityRequirements.kind,
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
      isExclusion: eligibilityRequirements.isExclusion,
      structured: eligibilityRequirements.structured,
      sortOrder: eligibilityRequirements.sortOrder,
    })
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, opportunityId))
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label));

  return rows.map((row) => ({ ...row, kind: row.kind as EligibilityKind }));
}

/**
 * Creates an application and its checklist from the record's published
 * requirements. Nothing is generated from an unverified or unpublished record.
 */
export async function createApplication(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunitySlug: string;
    organisationId?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<CreateApplicationOutcome> {
  const now = input.now ?? new Date();
  const organisationId = input.organisationId ?? null;

  authoriseCreate(input.actor, organisationId);

  const limit = await consumeRateLimit(db, RATE_LIMITS.applicationCreate, input.actor.userId, {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const profile = await loadProfile(db, input.actor, organisationId);
  if (!profile) {
    return {
      ok: false,
      code: 'no_profile',
      message:
        'Create an applicant profile first. An application is prepared against the profile it was started from.',
    };
  }

  const [opportunity] = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      slug: opportunities.slug,
    })
    .from(opportunities)
    .where(and(eq(opportunities.slug, input.opportunitySlug), ...publicVisibilityConditions))
    .limit(1);

  if (!opportunity) {
    return {
      ok: false,
      code: 'not_found',
      message: 'That opportunity is not published, so an application cannot be started.',
    };
  }

  const existing = await db
    .select({ id: applications.id })
    .from(applications)
    .where(
      and(
        eq(applications.opportunityId, opportunity.id),
        isNull(applications.deletedAt),
        sql`${applications.status} <> 'archived'`,
        organisationId
          ? eq(applications.organisationId, organisationId)
          : and(
              isNull(applications.organisationId),
              eq(applications.applicantUserId, input.actor.userId),
            )!,
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    return {
      ok: false,
      code: 'duplicate',
      message: 'You already have an active application for this opportunity.',
    };
  }

  const requirements = await requirementsFor(db, opportunity.id);
  const drafts = buildChecklistDrafts(requirements);

  const contexts = await resolvePlanContexts(db, {
    userId: input.actor.userId,
    organisationId,
    now,
  });
  const allowance = applicationAllowance(contexts, input.actor.userId, organisationId, now);

  try {
    const created = await withUsageLock(db, allowance.subject, async (tx) => {
      // Counted inside the lock so two concurrent creates cannot both take the
      // last slot on a shared organisation allowance.
      const used = await countLiveUsage(tx, {
        subject: allowance.subject,
        metric: 'active_applications',
      });
      if (allowance.limit !== undefined && allowance.limit !== null && used >= allowance.limit) {
        return {
          ok: false as const,
          code: 'limit_reached' as const,
          message: `This plan tracks ${allowance.limit} active applications. Close or archive one, or move to a plan with more room.`,
          used,
          limit: allowance.limit,
          upgradeTo: allowance.planCode,
        };
      }

      const [application] = await tx
        .insert(applications)
        .values({
          opportunityId: opportunity.id,
          applicantUserId: input.actor.userId,
          organisationId,
          status: 'draft',
          statusChangedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: applications.id });

      if (drafts.length > 0) {
        await tx.insert(applicationChecklistItems).values(
          drafts.map((draft) => ({
            applicationId: application!.id,
            source: draft.source,
            requirementId: draft.requirementId,
            kind: draft.kind,
            sourceFingerprint: draft.sourceFingerprint,
            title: draft.title,
            detail: draft.detail,
            isMandatory: draft.isMandatory,
            sortOrder: draft.sortOrder,
            createdAt: now,
            updatedAt: now,
          })),
        );
      }

      return application!;
    });

    // The transaction returns either the new row or the refusal, never both.
    if ('ok' in created) return created;

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'application.created',
      entityType: 'application',
      entityId: created.id,
      organisationId,
      ipHash: input.ipHash ?? null,
      metadata: { opportunityId: opportunity.id, checklistItems: drafts.length },
    });

    return { ok: true, applicationId: created.id, duplicate: false };
  } catch (error) {
    if ((error as { code?: string }).code === DUPLICATE_KEY) {
      return {
        ok: false,
        code: 'duplicate',
        message: 'You already have an active application for this opportunity.',
      };
    }
    throw error;
  }
}

export type ApplicationSummary = {
  id: string;
  status: ApplicationStatus;
  organisationId: string | null;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
  opportunityId: string;
  slug: string;
  title: string;
  providerName: string | null;
  fundingType: string;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  publicationStatus: string;
  verificationStatus: string;
};

export async function listApplications(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId?: string | null;
    status?: ApplicationStatus | 'all';
    includeArchived?: boolean;
  },
): Promise<ApplicationSummary[]> {
  const organisationId = input.organisationId ?? null;

  if (organisationId) {
    if (!isActiveOrganisationMember(input.actor, organisationId)) throw new AuthorisationError();
    authorizeOrganisation(input.actor, organisationId, 'org.applications.read');
  }

  const conditions = [
    isNull(applications.deletedAt),
    organisationId
      ? eq(applications.organisationId, organisationId)
      : and(
          isNull(applications.organisationId),
          eq(applications.applicantUserId, input.actor.userId),
        )!,
  ];

  if (input.status && input.status !== 'all') {
    conditions.push(eq(applications.status, input.status));
  }
  if (!input.includeArchived && (!input.status || input.status === 'all')) {
    conditions.push(sql`${applications.status} <> 'archived'`);
  }

  return db
    .select({
      id: applications.id,
      status: applications.status,
      organisationId: applications.organisationId,
      createdAt: applications.createdAt,
      updatedAt: applications.updatedAt,
      submittedAt: applications.submittedAt,
      opportunityId: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      providerName: fundingProviders.name,
      fundingType: opportunities.fundingType,
      closesAt: opportunities.closesAt,
      deadlineTimezone: opportunities.deadlineTimezone,
      publicationStatus: opportunities.publicationStatus,
      verificationStatus: opportunities.verificationStatus,
    })
    .from(applications)
    .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .where(and(...conditions))
    .orderBy(desc(applications.updatedAt));
}

export type ChecklistItemView = ChecklistItemLike & {
  kind: EligibilityKind | null;
  title: string;
  detail: string | null;
  response: string | null;
  aiDraft: string | null;
  aiDraftCreatedAt: Date | null;
  aiDraftConversationId: string | null;
  doneAt: Date | null;
};

export type ApplicationDetail = {
  application: ApplicationRow;
  canManage: boolean;
  opportunity: {
    id: string;
    slug: string;
    title: string;
    summary: string | null;
    fundingType: string;
    providerName: string | null;
    officialUrl: string;
    sourceName: string | null;
    sourceUrl: string | null;
    closesAt: Date | null;
    deadlineTimezone: string | null;
    publicationStatus: string;
    verificationStatus: string;
    lastVerifiedAt: Date | null;
  };
  /** False when the record is no longer publicly visible; the application is kept. */
  opportunityVisible: boolean;
  checklist: ChecklistItemView[];
  progress: ChecklistProgress;
  drift: RequirementDrift[];
  missing: ChecklistRequirement[];
  documents: DocumentSummary[];
  evaluation: MatchResult | null;
  hasProfile: boolean;
  nextStatuses: ApplicationStatusValue[];
  /** Set for an organisation application, so shared messages can link back. */
  organisationSlug: string | null;
};

export type DocumentSummary = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  description: string | null;
  version: number;
  supersedesId: string | null;
  applicationId: string | null;
  createdAt: Date;
};

export async function listDocumentsForApplication(
  db: AppDatabase,
  applicationId: string,
): Promise<DocumentSummary[]> {
  return db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      category: documents.category,
      description: documents.description,
      version: documents.version,
      supersedesId: documents.supersedesId,
      applicationId: documents.applicationId,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(
      and(
        eq(documents.applicationId, applicationId),
        isNull(documents.deletedAt),
        isNull(documents.archivedAt),
        eq(documents.status, 'stored'),
      ),
    )
    .orderBy(desc(documents.createdAt));
}

export async function loadApplicationDetail(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; now?: Date },
): Promise<ApplicationDetail | null> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId);
  if (!accessible) return null;

  const { application, canManage } = accessible;

  const [opportunity] = await db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      summary: opportunities.summary,
      fundingType: opportunities.fundingType,
      providerName: fundingProviders.name,
      officialUrl: opportunities.officialUrl,
      sourceName: opportunitySources.name,
      sourceUrl: opportunitySources.url,
      closesAt: opportunities.closesAt,
      deadlineTimezone: opportunities.deadlineTimezone,
      publicationStatus: opportunities.publicationStatus,
      verificationStatus: opportunities.verificationStatus,
      lastVerifiedAt: opportunities.lastVerifiedAt,
    })
    .from(opportunities)
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunitySources, eq(opportunities.sourceId, opportunitySources.id))
    .where(eq(opportunities.id, application.opportunityId))
    .limit(1);

  if (!opportunity) return null;

  const [visibleRow] = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(and(eq(opportunities.id, application.opportunityId), ...publicVisibilityConditions))
    .limit(1);
  const opportunityVisible = Boolean(visibleRow);

  const items = await db
    .select({
      id: applicationChecklistItems.id,
      source: applicationChecklistItems.source,
      requirementId: applicationChecklistItems.requirementId,
      sourceFingerprint: applicationChecklistItems.sourceFingerprint,
      title: applicationChecklistItems.title,
      detail: applicationChecklistItems.detail,
      kind: applicationChecklistItems.kind,
      isMandatory: applicationChecklistItems.isMandatory,
      isDone: applicationChecklistItems.isDone,
      doneAt: applicationChecklistItems.doneAt,
      response: applicationChecklistItems.response,
      aiDraft: applicationChecklistItems.aiDraft,
      aiDraftCreatedAt: applicationChecklistItems.aiDraftCreatedAt,
      aiDraftConversationId: applicationChecklistItems.aiDraftConversationId,
      sortOrder: applicationChecklistItems.sortOrder,
    })
    .from(applicationChecklistItems)
    .where(eq(applicationChecklistItems.applicationId, application.id))
    .orderBy(asc(applicationChecklistItems.sortOrder), asc(applicationChecklistItems.createdAt));

  const requirements = await requirementsFor(db, application.opportunityId);
  const drift = detectRequirementDrift(items, requirements);
  const missing = missingRequirements(items, requirements);
  const progress = computeProgress(items);
  const documentRows = await listDocumentsForApplication(db, application.id);

  const profile = await loadProfile(db, input.actor, application.organisationId ?? null).catch(
    (error) => {
      if (error instanceof AuthorisationError) return null;
      throw error;
    },
  );

  let evaluation: MatchResult | null = null;
  if (profile) {
    evaluation = await evaluateOpportunityBySlug(db, profile, opportunity.slug, { now });
  }

  const organisationSlug = application.organisationId
    ? ((
        await db
          .select({ slug: organisations.slug })
          .from(organisations)
          .where(eq(organisations.id, application.organisationId))
          .limit(1)
      )[0]?.slug ?? null)
    : null;

  return {
    application,
    canManage,
    opportunity,
    opportunityVisible,
    organisationSlug,
    checklist: items,
    progress,
    drift,
    missing,
    documents: documentRows,
    evaluation,
    hasProfile: Boolean(profile),
    nextStatuses: canManage ? allowedNextStatuses(application.status) : [],
  };
}

export type ApplicationMutationOutcome =
  { ok: true; notice?: string } | { ok: false; code: string; message: string };

/** Applies a status change through the shared transition rules. */
export async function updateApplicationStatus(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    to: ApplicationStatusValue;
    submittedOn?: string | null;
    reference?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ApplicationMutationOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) {
    return { ok: false, code: 'not_found', message: 'Application not found.' };
  }

  const { application } = accessible;

  const evidence =
    input.submittedOn && input.reference
      ? { submittedAt: new Date(`${input.submittedOn}T00:00:00.000Z`), reference: input.reference }
      : null;

  const plan = planStatusChange({
    from: application.status,
    to: input.to,
    hasSubmissionEvidence: Boolean(evidence),
    submittedAt: evidence?.submittedAt ?? application.submittedAt,
    archivedAt: application.archivedAt,
    now,
  });

  if (!plan.ok) {
    return { ok: false, code: plan.code, message: plan.message };
  }
  if (!plan.changed) {
    return { ok: true, notice: 'The application is already in that state.' };
  }

  await db
    .update(applications)
    .set({
      status: plan.status,
      submittedAt: plan.submittedAt,
      archivedAt: plan.archivedAt,
      externalReference: evidence?.reference ?? application.externalReference,
      statusChangedAt: now,
      updatedAt: now,
    })
    .where(eq(applications.id, application.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.status_changed',
    entityType: 'application',
    entityId: application.id,
    organisationId: application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { from: application.status, to: plan.status },
  });

  return {
    ok: true,
    notice:
      plan.status === 'archived'
        ? 'Archived. It no longer counts as an active application.'
        : 'Status updated.',
  };
}

export async function updateApplicationNotes(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    notes: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ApplicationMutationOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  await db
    .update(applications)
    .set({ notes: input.notes, updatedAt: now })
    .where(eq(applications.id, accessible.application.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.notes_updated',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { length: input.notes?.length ?? 0 },
  });

  return { ok: true, notice: 'Notes saved.' };
}

/** An applicant-created task is labelled as theirs, never as a provider rule. */
export async function addApplicantTask(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    title: string;
    detail: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ApplicationMutationOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const [last] = await db
    .select({ sortOrder: applicationChecklistItems.sortOrder })
    .from(applicationChecklistItems)
    .where(eq(applicationChecklistItems.applicationId, accessible.application.id))
    .orderBy(desc(applicationChecklistItems.sortOrder))
    .limit(1);

  await db.insert(applicationChecklistItems).values({
    applicationId: accessible.application.id,
    source: 'applicant_task',
    title: input.title,
    detail: input.detail,
    isMandatory: false,
    sortOrder: (last?.sortOrder ?? 0) + 1,
    createdAt: now,
    updatedAt: now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.task_added',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { titleLength: input.title.length },
  });

  return { ok: true, notice: 'Task added to your checklist.' };
}

/** Marks an item done or not done and stores the applicant's own response. */
export async function updateChecklistItem(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    itemId: string;
    isDone: boolean;
    response: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ApplicationMutationOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const [item] = await db
    .select({ id: applicationChecklistItems.id })
    .from(applicationChecklistItems)
    .where(
      and(
        eq(applicationChecklistItems.id, input.itemId),
        eq(applicationChecklistItems.applicationId, accessible.application.id),
      ),
    )
    .limit(1);

  if (!item) return { ok: false, code: 'not_found', message: 'Checklist item not found.' };

  await db
    .update(applicationChecklistItems)
    .set({
      isDone: input.isDone,
      doneAt: input.isDone ? now : null,
      response: input.response,
      responseUpdatedAt: now,
      updatedAt: now,
    })
    .where(eq(applicationChecklistItems.id, item.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: input.isDone
      ? 'application.checklist_item_done'
      : 'application.checklist_item_reopened',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { itemId: item.id },
  });

  return { ok: true };
}

/** Adds requirements published after the application was created. */
export async function addMissingRequirements(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; ipHash?: string | null; now?: Date },
): Promise<ApplicationMutationOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const requirements = await requirementsFor(db, accessible.application.opportunityId);
  const items = await db
    .select({
      id: applicationChecklistItems.id,
      source: applicationChecklistItems.source,
      requirementId: applicationChecklistItems.requirementId,
      sourceFingerprint: applicationChecklistItems.sourceFingerprint,
      title: applicationChecklistItems.title,
      isMandatory: applicationChecklistItems.isMandatory,
      isDone: applicationChecklistItems.isDone,
    })
    .from(applicationChecklistItems)
    .where(eq(applicationChecklistItems.applicationId, accessible.application.id));

  const missing = missingRequirements(items, requirements);
  if (missing.length === 0) {
    return { ok: true, notice: 'Your checklist already covers every stated requirement.' };
  }

  const [last] = await db
    .select({ sortOrder: applicationChecklistItems.sortOrder })
    .from(applicationChecklistItems)
    .where(eq(applicationChecklistItems.applicationId, accessible.application.id))
    .orderBy(desc(applicationChecklistItems.sortOrder))
    .limit(1);

  const drafts = buildChecklistDrafts(missing);

  await db.insert(applicationChecklistItems).values(
    drafts.map((draft, index) => ({
      applicationId: accessible.application.id,
      source: draft.source,
      requirementId: draft.requirementId,
      kind: draft.kind,
      sourceFingerprint: draft.sourceFingerprint,
      title: draft.title,
      detail: draft.detail,
      isMandatory: draft.isMandatory,
      sortOrder: (last?.sortOrder ?? 0) + index + 1,
      createdAt: now,
      updatedAt: now,
    })),
  );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.requirements_added',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { added: drafts.length },
  });

  return { ok: true, notice: `${drafts.length} requirement(s) added to your checklist.` };
}

/** Soft-deletes an application. Documents linked to it are removed with it. */
export async function deleteApplication(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; ipHash?: string | null; now?: Date },
): Promise<ApplicationMutationOutcome> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  await db.transaction(async (tx) => {
    await tx
      .update(documents)
      .set({ deletedAt: now, status: 'deleted' })
      .where(
        and(eq(documents.applicationId, accessible.application.id), isNull(documents.deletedAt)),
      );

    await tx
      .update(applications)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(applications.id, accessible.application.id));
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.deleted',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, notice: 'Application deleted.' };
}

/** Every application with a deadline, for the upcoming-deadline panel. */
export async function upcomingDeadlines(
  db: AppDatabase,
  input: { actor: Actor; organisationId?: string | null; now?: Date; days?: number },
): Promise<ApplicationSummary[]> {
  const rows = await listApplications(db, {
    actor: input.actor,
    organisationId: input.organisationId ?? null,
  });
  const now = input.now ?? new Date();
  const horizon = now.getTime() + (input.days ?? 60) * 24 * 60 * 60 * 1000;

  return rows.filter(
    (row) =>
      row.closesAt !== null &&
      row.closesAt.getTime() > now.getTime() &&
      row.closesAt.getTime() <= horizon &&
      row.status !== 'archived' &&
      row.status !== 'withdrawn',
  );
}

/** Profiles the viewer can start an application from, for the create form. */
export async function applicationScopes(db: AppDatabase, actor: Actor) {
  const personal = await db
    .select({ id: applicantProfiles.id })
    .from(applicantProfiles)
    .where(
      and(eq(applicantProfiles.userId, actor.userId), isNull(applicantProfiles.organisationId)),
    )
    .limit(1);

  const organisationIds = actor.memberships
    .filter((membership) => membership.status === 'active')
    .filter((membership) => canOrganisation(membership.role, 'org.applications.manage'))
    .map((membership) => membership.organisationId);

  const organisationProfiles =
    organisationIds.length > 0
      ? await db
          .select({ id: applicantProfiles.id, organisationId: applicantProfiles.organisationId })
          .from(applicantProfiles)
          .where(inArray(applicantProfiles.organisationId, organisationIds))
      : [];

  return {
    hasPersonalProfile: personal.length > 0,
    organisationProfiles,
  };
}
