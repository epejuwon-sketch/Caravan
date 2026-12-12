/**
 * Organisation dashboard metrics.
 *
 * Every number here is a count over rows the actor is allowed to read. Nothing is
 * estimated, extrapolated or seeded: an organisation with no applications sees
 * zeros and an empty state, and a reviewer sees only their own assignments.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationChecklistItems,
  applicationReviewers,
  applicationReviews,
  applications,
  auditEvents,
  fundingProviders,
  opportunities,
  organisationMembers,
  organisations,
  savedOpportunities,
  users,
} from '@/server/db/schema';
import type { ApplicationStatus, ReviewState } from '@/server/db/schema/enums';
import {
  AuthorisationError,
  canOrganisation,
  getOrganisationRole,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';
import { loadProfile, profileCompleteness } from '@/modules/profiles/service';
import { APPLICATION_STATUSES } from '@/modules/workspace/status';

const ACTIVE_STATUSES: readonly ApplicationStatus[] = APPLICATION_STATUSES.filter(
  (status) => status !== 'archived' && status !== 'withdrawn',
);

export type PipelineRow = {
  applicationId: string;
  title: string;
  slug: string;
  providerName: string | null;
  status: ApplicationStatus;
  reviewState: ReviewState | null;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  updatedAt: Date;
};

export type OrganisationDashboard = {
  organisation: {
    id: string;
    name: string;
    slug: string;
    role: string;
    memberCount: number;
    verified: boolean;
  };
  /** Null when the actor may read the organisation but not its applications. */
  pipeline: {
    total: number;
    active: number;
    byStatus: Partial<Record<ApplicationStatus, number>>;
    preparing: number;
    awaitingReview: number;
    recordedOutcomes: number;
  } | null;
  deadlines: PipelineRow[];
  recentlyUpdated: PipelineRow[];
  savedCount: number | null;
  outstandingTasks: { total: number; items: { applicationId: string; title: string }[] } | null;
  profileCompleteness: { percent: number; missing: string[] } | null;
  recentActivity: {
    action: string;
    entityType: string;
    createdAt: Date;
    actorName: string | null;
  }[];
  /** Reviewer mode: the applications assigned to this user, with their review state. */
  assignedToMe: PipelineRow[];
};

export async function loadOrganisationDashboard(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; now?: Date; deadlineDays?: number },
): Promise<OrganisationDashboard | null> {
  const now = input.now ?? new Date();
  const role = getOrganisationRole(input.actor, input.organisationId);
  if (!role || !isActiveOrganisationMember(input.actor, input.organisationId)) return null;
  if (!canOrganisation(role, 'org.read')) return null;

  const [organisation] = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      verifiedAt: organisations.verifiedAt,
    })
    .from(organisations)
    .where(and(eq(organisations.id, input.organisationId), isNull(organisations.deletedAt)))
    .limit(1);

  if (!organisation) return null;

  const [memberCount] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, input.organisationId),
        eq(organisationMembers.status, 'active'),
      ),
    );

  const canReadApplications = canOrganisation(role, 'org.applications.read');

  const baseRows = canReadApplications
    ? await db
        .select({
          applicationId: applications.id,
          title: opportunities.title,
          slug: opportunities.slug,
          providerName: fundingProviders.name,
          status: applications.status,
          reviewState: applicationReviews.state,
          closesAt: opportunities.closesAt,
          deadlineTimezone: opportunities.deadlineTimezone,
          updatedAt: applications.updatedAt,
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
          ),
        )
        .orderBy(desc(applications.updatedAt))
    : [];

  const byStatus = baseRows.reduce<Partial<Record<ApplicationStatus, number>>>((totals, row) => {
    totals[row.status] = (totals[row.status] ?? 0) + 1;
    return totals;
  }, {});

  const preparingStatuses: readonly ApplicationStatus[] = [
    'draft',
    'preparing',
    'ready_for_review',
  ];
  const recordedStatuses: readonly ApplicationStatus[] = [
    'submitted',
    'under_review',
    'shortlisted',
    'awarded',
    'rejected',
  ];

  const horizon = new Date(now.getTime() + (input.deadlineDays ?? 60) * 24 * 60 * 60 * 1000);

  const deadlines = canReadApplications
    ? await db
        .select({
          applicationId: applications.id,
          title: opportunities.title,
          slug: opportunities.slug,
          providerName: fundingProviders.name,
          status: applications.status,
          reviewState: applicationReviews.state,
          closesAt: opportunities.closesAt,
          deadlineTimezone: opportunities.deadlineTimezone,
          updatedAt: applications.updatedAt,
        })
        .from(applications)
        .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
        .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
        .leftJoin(applicationReviews, eq(applicationReviews.applicationId, applications.id))
        .where(
          and(
            eq(applications.organisationId, input.organisationId),
            isNull(applications.deletedAt),
            inArray(applications.status, [...ACTIVE_STATUSES]),
            gt(opportunities.closesAt, now),
            lte(opportunities.closesAt, horizon),
          ),
        )
        .orderBy(asc(opportunities.closesAt))
        .limit(5)
    : [];

  const outstandingTasks = canReadApplications
    ? await (async () => {
        const [total] = await db
          .select({ total: sql<number>`count(*)::int` })
          .from(applicationChecklistItems)
          .innerJoin(applications, eq(applications.id, applicationChecklistItems.applicationId))
          .where(
            and(
              eq(applications.organisationId, input.organisationId),
              isNull(applications.deletedAt),
              ne(applications.status, 'archived'),
              eq(applicationChecklistItems.isMandatory, true),
              eq(applicationChecklistItems.isDone, false),
            ),
          );

        const items = await db
          .select({
            applicationId: applications.id,
            title: applicationChecklistItems.title,
          })
          .from(applicationChecklistItems)
          .innerJoin(applications, eq(applications.id, applicationChecklistItems.applicationId))
          .where(
            and(
              eq(applications.organisationId, input.organisationId),
              isNull(applications.deletedAt),
              ne(applications.status, 'archived'),
              eq(applicationChecklistItems.isMandatory, true),
              eq(applicationChecklistItems.isDone, false),
            ),
          )
          .orderBy(asc(applicationChecklistItems.sortOrder))
          .limit(8);

        return { total: Number(total?.total ?? 0), items };
      })()
    : null;

  const savedCount = canReadApplications
    ? ((
        await db
          .select({ total: sql<number>`count(*)::int` })
          .from(savedOpportunities)
          .where(eq(savedOpportunities.organisationId, input.organisationId))
      )[0]?.total ?? 0)
    : null;

  const profile = await loadProfile(db, input.actor, input.organisationId).catch((error) => {
    if (error instanceof AuthorisationError) return null;
    throw error;
  });
  const completeness = profile ? profileCompleteness(profile) : null;

  const activity = await db
    .select({
      action: auditEvents.action,
      entityType: auditEvents.entityType,
      createdAt: auditEvents.createdAt,
      actorName: users.displayName,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(eq(auditEvents.organisationId, input.organisationId))
    .orderBy(desc(auditEvents.createdAt))
    .limit(8);

  // A reviewer sees the queue rather than the pipeline; the query is scoped to
  // their active assignments, so it cannot show an unassigned application.
  const assignedToMe = canReadApplications
    ? []
    : await db
        .select({
          applicationId: applications.id,
          title: opportunities.title,
          slug: opportunities.slug,
          providerName: fundingProviders.name,
          status: applications.status,
          reviewState: applicationReviews.state,
          closesAt: opportunities.closesAt,
          deadlineTimezone: opportunities.deadlineTimezone,
          updatedAt: applications.updatedAt,
        })
        .from(applicationReviewers)
        .innerJoin(applicationReviews, eq(applicationReviews.id, applicationReviewers.reviewId))
        .innerJoin(applications, eq(applications.id, applicationReviews.applicationId))
        .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
        .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
        .where(
          and(
            eq(applicationReviewers.userId, input.actor.userId),
            isNull(applicationReviewers.removedAt),
            eq(applicationReviews.organisationId, input.organisationId),
            isNull(applications.deletedAt),
          ),
        )
        .orderBy(desc(applicationReviews.updatedAt))
        .limit(10);

  return {
    organisation: {
      id: organisation.id,
      name: organisation.name,
      slug: organisation.slug,
      role,
      memberCount: Number(memberCount?.total ?? 0),
      verified: organisation.verifiedAt !== null,
    },
    pipeline: canReadApplications
      ? {
          total: baseRows.length,
          active: baseRows.filter((row) => ACTIVE_STATUSES.includes(row.status)).length,
          byStatus,
          preparing: baseRows.filter((row) => preparingStatuses.includes(row.status)).length,
          awaitingReview: baseRows.filter(
            (row) =>
              row.reviewState !== null &&
              row.reviewState !== 'completed' &&
              !recordedStatuses.includes(row.status),
          ).length,
          recordedOutcomes: baseRows.filter((row) => recordedStatuses.includes(row.status)).length,
        }
      : null,
    deadlines,
    recentlyUpdated: baseRows.slice(0, 5),
    savedCount,
    outstandingTasks,
    profileCompleteness: completeness
      ? { percent: completeness.percent, missing: completeness.missing.map((field) => field.label) }
      : null,
    recentActivity: activity,
    assignedToMe,
  };
}
