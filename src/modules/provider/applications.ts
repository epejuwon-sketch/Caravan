/**
 * Provider-side application workspace.
 *
 * Every read and write resolves the provider membership from the database, then
 * checks that the programme is owned by that provider. Applicant-side access is
 * untouched: this module never grants the applicant workspace, and the applicant
 * never sees a provider's internal notes.
 */
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  applicantProfiles,
  documents,
  organisationMembers,
  opportunities,
  organisations,
  providerDecisions,
  providerMessages,
  providerReviewers,
  users,
} from '@/server/db/schema';
import type { ProviderDecision } from '@/server/db/schema/enums';
import { canOrganisation, type Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import { NOTIFICATION_TYPES, notify, notifyMany } from '@/modules/notifications/in-app';
import { findAccessibleApplication } from '@/modules/workspace/applications';
import {
  findProviderApplication,
  getProviderContext,
  isProviderAssignedReviewer,
  type ProviderApplicationAccess,
} from './access';

export type ProviderApplicationSummary = {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  opportunitySlug: string;
  applicantName: string;
  applicantType: string | null;
  status: string;
  submittedAt: Date | null;
  createdAt: Date;
  latestDecision: ProviderDecision | null;
  decisionReleased: boolean;
  assignedToMe: boolean;
};

/** Provider admins and reviewers, for notifications about applicant replies. */
async function providerStaff(db: AppDatabase, organisationId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: organisationMembers.userId, role: organisationMembers.role })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, organisationId),
        eq(organisationMembers.status, 'active'),
      ),
    );
  return rows
    .filter((row) => canOrganisation(row.role, 'provider.applications.review'))
    .map((row) => row.userId);
}

export async function listProviderApplications(
  db: AppDatabase,
  input: { actor: Actor; organisationSlug: string; programmeId?: string },
): Promise<ProviderApplicationSummary[]> {
  const context = await getProviderContext(
    db,
    input.actor,
    input.organisationSlug,
    'provider.applications.read',
  );
  if (!context) return [];

  const programmeRows = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.ownerOrganisationId, context.organisation.id),
        isNull(opportunities.deletedAt),
      ),
    );

  const programmeIds = programmeRows
    .map((row) => row.id)
    .filter((id) => !input.programmeId || id === input.programmeId);
  if (programmeIds.length === 0) return [];

  const rows = await db
    .select({
      application: applications,
      opportunityTitle: opportunities.title,
      opportunitySlug: opportunities.slug,
      applicantName: users.displayName,
      applicantType: applicantProfiles.applicantType,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .innerJoin(users, eq(users.id, applications.applicantUserId))
    .leftJoin(applicantProfiles, eq(applicantProfiles.userId, applications.applicantUserId))
    .where(and(inArray(applications.opportunityId, programmeIds), isNull(applications.deletedAt)))
    .orderBy(desc(applications.createdAt));

  const result: ProviderApplicationSummary[] = [];
  for (const row of rows) {
    const [latest] = await db
      .select()
      .from(providerDecisions)
      .where(eq(providerDecisions.applicationId, row.application.id))
      .orderBy(desc(providerDecisions.createdAt))
      .limit(1);

    result.push({
      id: row.application.id,
      opportunityId: row.application.opportunityId,
      opportunityTitle: row.opportunityTitle,
      opportunitySlug: row.opportunitySlug,
      applicantName: row.applicantName,
      applicantType: row.applicantType ?? null,
      status: row.application.status,
      submittedAt: row.application.submittedAt,
      createdAt: row.application.createdAt,
      latestDecision: latest?.decision ?? null,
      decisionReleased: Boolean(latest?.releasedAt),
      assignedToMe: await isProviderAssignedReviewer(db, row.application.id, input.actor.userId),
    });
  }

  return result;
}

export type ProviderMessageView = {
  id: string;
  kind: 'message' | 'info_request' | 'response';
  visibility: 'internal' | 'shared';
  body: string;
  authorName: string | null;
  authorIsProvider: boolean;
  parentId: string | null;
  createdAt: Date;
};

export type ProviderDecisionView = {
  id: string;
  decision: ProviderDecision;
  explanation: string | null;
  decidedByName: string | null;
  releasedAt: Date | null;
  createdAt: Date;
};

export type ProviderDocumentView = {
  id: string;
  fileName: string;
  category: string;
  description: string | null;
  createdAt: Date;
};

export type ProviderApplicationDetail = {
  access: ProviderApplicationAccess;
  organisationName: string;
  applicant: {
    displayName: string;
    applicantType: string | null;
    countryCode: string | null;
    registrationStatus: string | null;
    sectors: string[] | null;
  };
  documents: ProviderDocumentView[];
  messages: ProviderMessageView[];
  decisions: ProviderDecisionView[];
  reviewers: { userId: string; displayName: string; role: string; assignedAt: Date }[];
  assignedToMe: boolean;
};

/**
 * Loads one application for a provider member. Internal notes are filtered out
 * for a member who may read the queue but not review.
 */
export async function loadProviderApplication(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string },
): Promise<ProviderApplicationDetail | null> {
  const access = await findProviderApplication(db, input.actor, input.applicationId);
  if (!access) return null;

  const [organisation] = await db
    .select({ name: organisations.name })
    .from(organisations)
    .where(eq(organisations.id, access.account.organisationId))
    .limit(1);

  const [applicant] = await db
    .select({
      displayName: users.displayName,
      applicantType: applicantProfiles.applicantType,
      countryCode: applicantProfiles.countryCode,
      registrationStatus: applicantProfiles.registrationStatus,
      sectors: applicantProfiles.sectors,
    })
    .from(users)
    .leftJoin(applicantProfiles, eq(applicantProfiles.userId, users.id))
    .where(eq(users.id, access.application.applicantUserId))
    .limit(1);

  const documentRows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      category: documents.category,
      description: documents.description,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(
      and(
        eq(documents.applicationId, access.application.id),
        isNull(documents.deletedAt),
        eq(documents.status, 'stored'),
      ),
    )
    .orderBy(desc(documents.createdAt));

  const messageRows = await db
    .select({
      message: providerMessages,
      authorName: users.displayName,
    })
    .from(providerMessages)
    .leftJoin(users, eq(users.id, providerMessages.authorUserId))
    .where(eq(providerMessages.applicationId, access.application.id))
    .orderBy(asc(providerMessages.createdAt));

  const decisionRows = await db
    .select({
      decision: providerDecisions,
      decidedByName: users.displayName,
    })
    .from(providerDecisions)
    .leftJoin(users, eq(users.id, providerDecisions.decidedByUserId))
    .where(eq(providerDecisions.applicationId, access.application.id))
    .orderBy(desc(providerDecisions.createdAt));

  const reviewerRows = await db
    .select({
      userId: providerReviewers.userId,
      displayName: users.displayName,
      role: organisationMembers.role,
      assignedAt: providerReviewers.assignedAt,
    })
    .from(providerReviewers)
    .innerJoin(users, eq(users.id, providerReviewers.userId))
    .leftJoin(
      organisationMembers,
      and(
        eq(organisationMembers.userId, providerReviewers.userId),
        eq(organisationMembers.organisationId, access.account.organisationId),
      ),
    )
    .where(
      and(
        eq(providerReviewers.applicationId, access.application.id),
        isNull(providerReviewers.removedAt),
      ),
    )
    .orderBy(asc(providerReviewers.assignedAt));

  return {
    access,
    organisationName: organisation?.name ?? 'Funding provider',
    applicant: {
      displayName: applicant?.displayName ?? 'Applicant',
      applicantType: applicant?.applicantType ?? null,
      countryCode: applicant?.countryCode ?? null,
      registrationStatus: applicant?.registrationStatus ?? null,
      sectors: applicant?.sectors ?? null,
    },
    documents: documentRows,
    messages: messageRows
      .filter((row) => access.canReview || row.message.visibility === 'shared')
      .map((row) => ({
        id: row.message.id,
        kind: row.message.kind,
        visibility: row.message.visibility,
        body: row.message.body,
        authorName: row.authorName ?? null,
        authorIsProvider: row.message.organisationId === access.account.organisationId,
        parentId: row.message.parentId,
        createdAt: row.message.createdAt,
      })),
    decisions: decisionRows.map((row) => ({
      id: row.decision.id,
      decision: row.decision.decision,
      explanation: row.decision.explanation,
      decidedByName: row.decidedByName ?? null,
      releasedAt: row.decision.releasedAt,
      createdAt: row.decision.createdAt,
    })),
    reviewers: reviewerRows.map((row) => ({
      userId: row.userId,
      displayName: row.displayName,
      role: row.role ?? 'member',
      assignedAt: row.assignedAt,
    })),
    assignedToMe: reviewerRows.some((row) => row.userId === input.actor.userId),
  };
}

async function guardWrite(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; permission: 'review' | 'message' | 'decide' },
  rule: keyof typeof RATE_LIMITS,
  now: Date,
): Promise<{ access: ProviderApplicationAccess } | { error: string }> {
  const access = await findProviderApplication(
    db,
    input.actor,
    input.applicationId,
    input.permission,
  );
  if (!access) return { error: 'Application not found.' };

  const decision = await consumeRateLimit(db, RATE_LIMITS[rule], `user:${input.actor.userId}`, {
    now,
  });
  if (!decision.allowed) return { error: retryAfterMessage(decision) };

  return { access };
}

export async function assignProviderReviewer(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    reviewerUserId: string;
    note?: string | null;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const guarded = await guardWrite(
    db,
    { actor: input.actor, applicationId: input.applicationId, permission: 'review' },
    'providerWrite',
    now,
  );
  if ('error' in guarded) return { ok: false, message: guarded.error };
  const { access } = guarded;

  if (!canOrganisation(access.role, 'provider.applications.review')) {
    return { ok: false, message: 'You cannot assign reviewers on this programme.' };
  }

  const [member] = await db
    .select({ role: organisationMembers.role })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, access.account.organisationId),
        eq(organisationMembers.userId, input.reviewerUserId),
        eq(organisationMembers.status, 'active'),
      ),
    )
    .limit(1);

  if (!member || !canOrganisation(member.role, 'provider.applications.review')) {
    return { ok: false, message: 'That person is not an active reviewer for this provider.' };
  }

  const [existing] = await db
    .select({ id: providerReviewers.id })
    .from(providerReviewers)
    .where(
      and(
        eq(providerReviewers.applicationId, access.application.id),
        eq(providerReviewers.userId, input.reviewerUserId),
        isNull(providerReviewers.removedAt),
      ),
    )
    .limit(1);

  if (existing) return { ok: true, notice: 'Already assigned.' };

  await db.insert(providerReviewers).values({
    applicationId: access.application.id,
    providerAccountId: access.account.id,
    userId: input.reviewerUserId,
    assignedByUserId: input.actor.userId,
    note: input.note?.trim() || null,
    assignedAt: now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.reviewer_assigned',
    entityType: 'application',
    entityId: access.application.id,
    organisationId: access.account.organisationId,
    metadata: { reviewerUserId: input.reviewerUserId },
    ipHash: input.ipHash ?? null,
  });

  await notify(db, {
    userId: input.reviewerUserId,
    type: NOTIFICATION_TYPES.providerReviewerAssigned,
    title: 'You were assigned a provider application',
    body: `${access.opportunity.title} needs your review.`,
    entityType: 'application',
    entityId: access.application.id,
    now,
  });

  return { ok: true, notice: 'Reviewer assigned.' };
}

export async function removeProviderReviewer(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    reviewerUserId: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const guarded = await guardWrite(
    db,
    { actor: input.actor, applicationId: input.applicationId, permission: 'review' },
    'providerWrite',
    now,
  );
  if ('error' in guarded) return { ok: false, message: guarded.error };
  const { access } = guarded;

  if (!canOrganisation(access.role, 'provider.applications.review')) {
    return { ok: false, message: 'You cannot change reviewers on this programme.' };
  }

  await db
    .update(providerReviewers)
    .set({ removedAt: now })
    .where(
      and(
        eq(providerReviewers.applicationId, access.application.id),
        eq(providerReviewers.userId, input.reviewerUserId),
        isNull(providerReviewers.removedAt),
      ),
    );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.reviewer_removed',
    entityType: 'application',
    entityId: access.application.id,
    organisationId: access.account.organisationId,
    metadata: { reviewerUserId: input.reviewerUserId },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, notice: 'Reviewer removed.' };
}

async function insertMessage(
  db: AppDatabase,
  input: {
    access: ProviderApplicationAccess;
    actor: Actor;
    body: string;
    kind: 'message' | 'info_request' | 'response';
    visibility: 'internal' | 'shared';
    parentId?: string | null;
    now: Date;
  },
): Promise<string> {
  const [row] = await db
    .insert(providerMessages)
    .values({
      applicationId: input.access.application.id,
      providerAccountId: input.access.account.id,
      organisationId: input.access.account.organisationId,
      authorUserId: input.actor.userId,
      kind: input.kind,
      visibility: input.visibility,
      body: input.body,
      parentId: input.parentId ?? null,
      createdAt: input.now,
    })
    .returning({ id: providerMessages.id });
  return row?.id ?? '';
}

export async function addProviderNote(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; body: string; now?: Date; ipHash?: string | null },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const guarded = await guardWrite(
    db,
    { actor: input.actor, applicationId: input.applicationId, permission: 'review' },
    'providerWrite',
    now,
  );
  if ('error' in guarded) return { ok: false, message: guarded.error };

  const body = input.body.trim();
  if (body.length < 1 || body.length > 4000) {
    return { ok: false, message: 'Write a note between 1 and 4000 characters.' };
  }

  await insertMessage(db, {
    access: guarded.access,
    actor: input.actor,
    body,
    kind: 'message',
    visibility: 'internal',
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.note_added',
    entityType: 'application',
    entityId: guarded.access.application.id,
    organisationId: guarded.access.account.organisationId,
    metadata: { length: body.length },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, notice: 'Internal note saved. The applicant cannot see it.' };
}

export async function sendProviderMessage(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; body: string; now?: Date; ipHash?: string | null },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const guarded = await guardWrite(
    db,
    { actor: input.actor, applicationId: input.applicationId, permission: 'message' },
    'providerMessage',
    now,
  );
  if ('error' in guarded) return { ok: false, message: guarded.error };

  const body = input.body.trim();
  if (body.length < 1 || body.length > 4000) {
    return { ok: false, message: 'Write a message between 1 and 4000 characters.' };
  }

  await insertMessage(db, {
    access: guarded.access,
    actor: input.actor,
    body,
    kind: 'message',
    visibility: 'shared',
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.message_sent',
    entityType: 'application',
    entityId: guarded.access.application.id,
    organisationId: guarded.access.account.organisationId,
    metadata: { length: body.length },
    ipHash: input.ipHash ?? null,
  });

  await notify(db, {
    userId: guarded.access.application.applicantUserId,
    type: NOTIFICATION_TYPES.providerMessageReceived,
    title: `New message about ${guarded.access.opportunity.title}`,
    body: body.slice(0, 200),
    entityType: 'application',
    entityId: guarded.access.application.id,
    now,
  });

  return { ok: true, notice: 'Message sent to the applicant inside CARAVAN.' };
}

export async function requestProviderInformation(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; body: string; now?: Date; ipHash?: string | null },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const guarded = await guardWrite(
    db,
    { actor: input.actor, applicationId: input.applicationId, permission: 'message' },
    'providerMessage',
    now,
  );
  if ('error' in guarded) return { ok: false, message: guarded.error };

  const body = input.body.trim();
  if (body.length < 5 || body.length > 4000) {
    return { ok: false, message: 'Describe what you need, between 5 and 4000 characters.' };
  }

  await insertMessage(db, {
    access: guarded.access,
    actor: input.actor,
    body,
    kind: 'info_request',
    visibility: 'shared',
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.information_requested',
    entityType: 'application',
    entityId: guarded.access.application.id,
    organisationId: guarded.access.account.organisationId,
    metadata: { length: body.length },
    ipHash: input.ipHash ?? null,
  });

  await notify(db, {
    userId: guarded.access.application.applicantUserId,
    type: NOTIFICATION_TYPES.providerInformationRequested,
    title: `${guarded.access.opportunity.title}: information requested`,
    body: body.slice(0, 200),
    entityType: 'application',
    entityId: guarded.access.application.id,
    now,
  });

  return {
    ok: true,
    notice: 'Information request sent. The applicant sees it in their workspace.',
  };
}

export type ApplicantProviderActivity = {
  messages: ProviderMessageView[];
  decisions: ProviderDecisionView[];
  unreadRequests: number;
};

/**
 * The applicant's view of provider activity on their own application. Only
 * shared messages and released decisions are returned; an internal note or an
 * unreleased decision cannot reach this function's caller.
 */
export async function loadApplicantProviderActivity(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string },
): Promise<ApplicantProviderActivity | null> {
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId);
  if (!accessible) return null;

  const messageRows = await db
    .select({ message: providerMessages, authorName: users.displayName })
    .from(providerMessages)
    .leftJoin(users, eq(users.id, providerMessages.authorUserId))
    .where(
      and(
        eq(providerMessages.applicationId, accessible.application.id),
        eq(providerMessages.visibility, 'shared'),
      ),
    )
    .orderBy(asc(providerMessages.createdAt));

  const decisionRows = await db
    .select({ decision: providerDecisions, decidedByName: users.displayName })
    .from(providerDecisions)
    .leftJoin(users, eq(users.id, providerDecisions.decidedByUserId))
    .where(eq(providerDecisions.applicationId, accessible.application.id))
    .orderBy(desc(providerDecisions.createdAt));

  const messages = messageRows.map((row) => ({
    id: row.message.id,
    kind: row.message.kind,
    visibility: row.message.visibility,
    body: row.message.body,
    authorName: row.authorName ?? null,
    authorIsProvider: true,
    parentId: row.message.parentId,
    createdAt: row.message.createdAt,
  }));

  const answered = new Set(
    messageRows
      .filter((row) => row.message.kind === 'response' && row.message.parentId)
      .map((row) => row.message.parentId as string),
  );

  return {
    messages,
    decisions: decisionRows
      .filter((row) => row.decision.releasedAt !== null)
      .map((row) => ({
        id: row.decision.id,
        decision: row.decision.decision,
        explanation: row.decision.explanation,
        decidedByName: row.decidedByName ?? null,
        releasedAt: row.decision.releasedAt,
        createdAt: row.decision.createdAt,
      })),
    unreadRequests: messageRows.filter(
      (row) => row.message.kind === 'info_request' && !answered.has(row.message.id),
    ).length,
  };
}

export async function respondToProviderRequest(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    parentId: string;
    body: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId);
  if (!accessible) return { ok: false, message: 'Application not found.' };

  const body = input.body.trim();
  if (body.length < 1 || body.length > 4000) {
    return { ok: false, message: 'Write a reply between 1 and 4000 characters.' };
  }

  const [parent] = await db
    .select()
    .from(providerMessages)
    .where(
      and(
        eq(providerMessages.id, input.parentId),
        eq(providerMessages.applicationId, accessible.application.id),
        eq(providerMessages.kind, 'info_request'),
        eq(providerMessages.visibility, 'shared'),
      ),
    )
    .limit(1);

  if (!parent) return { ok: false, message: 'That information request no longer exists.' };

  const now = input.now ?? new Date();
  const [row] = await db
    .insert(providerMessages)
    .values({
      applicationId: accessible.application.id,
      providerAccountId: parent.providerAccountId,
      organisationId: parent.organisationId,
      authorUserId: input.actor.userId,
      kind: 'response',
      visibility: 'shared',
      body,
      parentId: parent.id,
      createdAt: now,
    })
    .returning({ id: providerMessages.id });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.information_provided',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: parent.organisationId,
    metadata: { requestId: parent.id },
    ipHash: input.ipHash ?? null,
  });

  const staff = await providerStaff(db, parent.organisationId);
  await notifyMany(db, staff, {
    type: NOTIFICATION_TYPES.providerInformationProvided,
    title: 'An applicant replied to your information request',
    body: body.slice(0, 200),
    entityType: 'application',
    entityId: accessible.application.id,
    excludeUserId: input.actor.userId,
    now,
  });

  void row;
  return { ok: true, notice: 'Reply sent to the provider.' };
}

export const PROVIDER_DECISIONS: readonly ProviderDecision[] = [
  'received',
  'under_review',
  'information_requested',
  'shortlisted',
  'awarded',
  'rejected',
  'withdrawn',
];

export const PROVIDER_DECISION_LABELS: Record<ProviderDecision, string> = {
  received: 'Received',
  under_review: 'Under review',
  information_requested: 'Additional information requested',
  shortlisted: 'Shortlisted',
  awarded: 'Awarded',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export const PROVIDER_DECISION_DESCRIPTIONS: Record<ProviderDecision, string> = {
  received: 'The provider has the application. No assessment has been recorded.',
  under_review: 'The provider is assessing the application.',
  information_requested: 'The provider asked for more information. The applicant sees the request.',
  shortlisted: 'The provider shortlisted the application.',
  awarded: 'The provider recorded an award. This is the provider’s own statement.',
  rejected: 'The provider recorded a rejection.',
  withdrawn: 'The provider withdrew the application from its process.',
};

/**
 * Records what the provider decided. This is the provider's own statement and is
 * never derived from CARAVAN's internal review or an eligibility evaluation.
 */
export async function recordProviderDecision(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    decision: ProviderDecision;
    explanation?: string | null;
    release: boolean;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const guarded = await guardWrite(
    db,
    { actor: input.actor, applicationId: input.applicationId, permission: 'decide' },
    'providerDecision',
    now,
  );
  if ('error' in guarded) return { ok: false, message: guarded.error };
  const { access } = guarded;

  if (!PROVIDER_DECISIONS.includes(input.decision)) {
    return { ok: false, message: 'Choose a valid decision.' };
  }

  const explanation = input.explanation?.trim() || null;
  if (explanation && explanation.length > 4000) {
    return { ok: false, message: 'Keep the explanation under 4000 characters.' };
  }
  if ((input.decision === 'rejected' || input.decision === 'awarded') && !explanation) {
    return { ok: false, message: 'Add a short explanation for an award or a rejection.' };
  }

  await db.insert(providerDecisions).values({
    applicationId: access.application.id,
    opportunityId: access.opportunity.id,
    providerAccountId: access.account.id,
    organisationId: access.account.organisationId,
    decidedByUserId: input.actor.userId,
    decision: input.decision,
    explanation,
    releasedAt: input.release ? now : null,
    createdAt: now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.decision_recorded',
    entityType: 'application',
    entityId: access.application.id,
    organisationId: access.account.organisationId,
    metadata: { decision: input.decision, released: input.release },
    ipHash: input.ipHash ?? null,
  });

  if (input.release) {
    await notify(db, {
      userId: access.application.applicantUserId,
      type: NOTIFICATION_TYPES.providerDecisionReleased,
      title: `Update on ${access.opportunity.title}`,
      body: `${PROVIDER_DECISION_LABELS[input.decision]}. Recorded by the funding provider.`,
      entityType: 'application',
      entityId: access.application.id,
      now,
    });
  }

  return {
    ok: true,
    notice: input.release
      ? 'Decision recorded and released to the applicant.'
      : 'Decision recorded. The applicant cannot see it until you release it.',
  };
}

export async function releaseProviderDecision(
  db: AppDatabase,
  input: { actor: Actor; decisionId: string; now?: Date; ipHash?: string | null },
): Promise<{ ok: true; notice?: string } | { ok: false; message: string }> {
  const [row] = await db
    .select()
    .from(providerDecisions)
    .where(eq(providerDecisions.id, input.decisionId))
    .limit(1);

  if (!row) return { ok: false, message: 'Decision not found.' };

  const access = await findProviderApplication(db, input.actor, row.applicationId, 'decide');
  if (!access || access.account.organisationId !== row.organisationId) {
    return { ok: false, message: 'Decision not found.' };
  }

  if (row.releasedAt) return { ok: true, notice: 'Already visible to the applicant.' };

  const now = input.now ?? new Date();
  await db
    .update(providerDecisions)
    .set({ releasedAt: now })
    .where(eq(providerDecisions.id, row.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.application.decision_released',
    entityType: 'application',
    entityId: row.applicationId,
    organisationId: row.organisationId,
    metadata: { decisionId: row.id, decision: row.decision },
    ipHash: input.ipHash ?? null,
  });

  await notify(db, {
    userId: access.application.applicantUserId,
    type: NOTIFICATION_TYPES.providerDecisionReleased,
    title: `Update on ${access.opportunity.title}`,
    body: `${PROVIDER_DECISION_LABELS[row.decision]}. Recorded by the funding provider.`,
    entityType: 'application',
    entityId: row.applicationId,
    now,
  });

  return { ok: true, notice: 'Decision released to the applicant.' };
}
