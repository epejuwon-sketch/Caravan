/**
 * Platform oversight of organisations and internal reviews.
 *
 * This is read-only. A platform administrator sees summaries, membership and
 * workflow state; application documents are deliberately excluded, because being
 * able to see that an application exists is not permission to read what an
 * applicant uploaded. Opening one organisation's detail writes an audit event.
 */
import { and, count, desc, eq, ilike, inArray, isNull, ne } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationReviewers,
  applicationReviews,
  applications,
  auditEvents,
  fundingProviders,
  opportunities,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type {
  ApplicationStatus,
  OrganisationMemberRole,
  OrganisationType,
  ReviewRecommendation,
  ReviewState,
} from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { authorizePlatform, type Actor } from '@/modules/identity/permissions';
import { escapeLikePattern } from '@/lib/sql-text';
import { REVIEW_STATE_LABELS } from '@/modules/reviews/state';

export type OrganisationDirectoryRow = {
  id: string;
  name: string;
  slug: string;
  type: OrganisationType;
  countryCode: string;
  verifiedAt: Date | null;
  createdAt: Date;
  memberCount: number;
  applicationCount: number;
  openReviewCount: number;
};

function requireOversight(actor: Actor): void {
  authorizePlatform(actor, 'platform.organisations.read');
}

/** The organisation directory. Counts are real aggregates over the database. */
export async function listOrganisationDirectory(
  db: AppDatabase,
  input: { actor: Actor; query?: string | null; limit?: number },
): Promise<OrganisationDirectoryRow[]> {
  requireOversight(input.actor);

  const term = input.query?.trim() ?? '';
  const rows = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
      countryCode: organisations.countryCode,
      verifiedAt: organisations.verifiedAt,
      createdAt: organisations.createdAt,
    })
    .from(organisations)
    .where(
      and(
        isNull(organisations.deletedAt),
        term.length > 0 ? ilike(organisations.name, `%${escapeLikePattern(term)}%`) : undefined,
      ),
    )
    .orderBy(organisations.name)
    .limit(Math.min(input.limit ?? 100, 200));

  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);

  const memberCounts = await db
    .select({ organisationId: organisationMembers.organisationId, total: count() })
    .from(organisationMembers)
    .where(
      and(
        inArray(organisationMembers.organisationId, ids),
        eq(organisationMembers.status, 'active'),
      ),
    )
    .groupBy(organisationMembers.organisationId);

  const applicationCounts = await db
    .select({ organisationId: applications.organisationId, total: count() })
    .from(applications)
    .where(
      and(
        inArray(applications.organisationId, ids),
        isNull(applications.deletedAt),
        ne(applications.status, 'archived'),
      ),
    )
    .groupBy(applications.organisationId);

  const openReviewCounts = await db
    .select({ organisationId: applicationReviews.organisationId, total: count() })
    .from(applicationReviews)
    .where(
      and(
        inArray(applicationReviews.organisationId, ids),
        ne(applicationReviews.state, 'completed'),
      ),
    )
    .groupBy(applicationReviews.organisationId);

  const toMap = (rowsIn: { organisationId: string | null; total: number | bigint }[]) =>
    new Map(rowsIn.map((row) => [row.organisationId ?? '', Number(row.total)]));

  const members = toMap(memberCounts);
  const appCounts = toMap(applicationCounts);
  const reviewCounts = toMap(openReviewCounts);

  return rows.map((row) => ({
    ...row,
    memberCount: members.get(row.id) ?? 0,
    applicationCount: appCounts.get(row.id) ?? 0,
    openReviewCount: reviewCounts.get(row.id) ?? 0,
  }));
}

export type OrganisationOversight = {
  organisation: {
    id: string;
    name: string;
    slug: string;
    type: OrganisationType;
    countryCode: string;
    description: string | null;
    verifiedAt: Date | null;
    createdAt: Date;
  };
  members: {
    userId: string;
    displayName: string;
    role: OrganisationMemberRole;
    status: string;
    joinedAt: Date | null;
  }[];
  applications: {
    id: string;
    title: string;
    status: ApplicationStatus;
    reviewState: ReviewState | null;
    updatedAt: Date;
  }[];
  applicationCounts: Partial<Record<ApplicationStatus, number>>;
  reviewCounts: Partial<Record<ReviewState, number>>;
  recentActivity: {
    action: string;
    entityType: string;
    createdAt: Date;
    actorName: string | null;
  }[];
};

/**
 * One organisation's oversight record. Application documents and applicant
 * personal records are not included; the audit event records the access.
 */
export async function loadOrganisationOversight(
  db: AppDatabase,
  input: { actor: Actor; slug: string; ipHash?: string | null; now?: Date },
): Promise<OrganisationOversight | null> {
  requireOversight(input.actor);

  const [organisation] = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
      countryCode: organisations.countryCode,
      description: organisations.description,
      verifiedAt: organisations.verifiedAt,
      createdAt: organisations.createdAt,
    })
    .from(organisations)
    .where(and(eq(organisations.slug, input.slug), isNull(organisations.deletedAt)))
    .limit(1);

  if (!organisation) return null;

  const members = await db
    .select({
      userId: organisationMembers.userId,
      displayName: users.displayName,
      role: organisationMembers.role,
      status: organisationMembers.status,
      joinedAt: organisationMembers.joinedAt,
    })
    .from(organisationMembers)
    .innerJoin(users, eq(users.id, organisationMembers.userId))
    .where(eq(organisationMembers.organisationId, organisation.id))
    .orderBy(organisationMembers.role, users.displayName);

  const applicationRows = await db
    .select({
      id: applications.id,
      title: opportunities.title,
      status: applications.status,
      reviewState: applicationReviews.state,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .leftJoin(applicationReviews, eq(applicationReviews.applicationId, applications.id))
    .where(and(eq(applications.organisationId, organisation.id), isNull(applications.deletedAt)))
    .orderBy(desc(applications.updatedAt))
    .limit(50);

  const activity = await db
    .select({
      action: auditEvents.action,
      entityType: auditEvents.entityType,
      createdAt: auditEvents.createdAt,
      actorName: users.displayName,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(eq(auditEvents.organisationId, organisation.id))
    .orderBy(desc(auditEvents.createdAt))
    .limit(20);

  const applicationCounts = applicationRows.reduce<Partial<Record<ApplicationStatus, number>>>(
    (totals, row) => {
      totals[row.status] = (totals[row.status] ?? 0) + 1;
      return totals;
    },
    {},
  );

  const reviewCounts = applicationRows.reduce<Partial<Record<ReviewState, number>>>(
    (totals, row) => {
      if (row.reviewState) totals[row.reviewState] = (totals[row.reviewState] ?? 0) + 1;
      return totals;
    },
    {},
  );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'admin.organisation_viewed',
    entityType: 'organisation',
    entityId: organisation.id,
    organisationId: organisation.id,
    ipHash: input.ipHash ?? null,
    metadata: { surface: 'admin.organisation_detail' },
  });

  return {
    organisation,
    members,
    applications: applicationRows,
    applicationCounts,
    reviewCounts,
    recentActivity: activity,
  };
}

export type ReviewOversightRow = {
  reviewId: string;
  organisationName: string;
  organisationSlug: string;
  applicationId: string;
  applicationTitle: string;
  providerName: string | null;
  state: ReviewState;
  stateLabel: string;
  recommendation: ReviewRecommendation | null;
  reviewerCount: number;
  updatedAt: Date;
  completedAt: Date | null;
};

/** Review queue across organisations, for monitoring only. */
export async function listReviewOversight(
  db: AppDatabase,
  input: { actor: Actor; state?: ReviewState | 'all'; limit?: number },
): Promise<ReviewOversightRow[]> {
  requireOversight(input.actor);

  const rows = await db
    .select({
      reviewId: applicationReviews.id,
      organisationName: organisations.name,
      organisationSlug: organisations.slug,
      applicationId: applications.id,
      applicationTitle: opportunities.title,
      providerName: fundingProviders.name,
      state: applicationReviews.state,
      recommendation: applicationReviews.recommendation,
      updatedAt: applicationReviews.updatedAt,
      completedAt: applicationReviews.completedAt,
    })
    .from(applicationReviews)
    .innerJoin(organisations, eq(organisations.id, applicationReviews.organisationId))
    .innerJoin(applications, eq(applications.id, applicationReviews.applicationId))
    .innerJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .where(
      input.state && input.state !== 'all' ? eq(applicationReviews.state, input.state) : undefined,
    )
    .orderBy(desc(applicationReviews.updatedAt))
    .limit(Math.min(input.limit ?? 100, 200));

  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.reviewId);

  const counts = await db
    .select({ reviewId: applicationReviewers.reviewId, total: count() })
    .from(applicationReviewers)
    .where(and(inArray(applicationReviewers.reviewId, ids), isNull(applicationReviewers.removedAt)))
    .groupBy(applicationReviewers.reviewId);

  const byReview = new Map(counts.map((row) => [row.reviewId, Number(row.total)]));

  return rows.map((row) => ({
    ...row,
    stateLabel: REVIEW_STATE_LABELS[row.state],
    reviewerCount: byReview.get(row.reviewId) ?? 0,
  }));
}

/** Counts of reviews by state, for the oversight summary. */
export async function reviewStateCounts(
  db: AppDatabase,
  actor: Actor,
): Promise<Record<ReviewState, number>> {
  requireOversight(actor);

  const rows = await db
    .select({ state: applicationReviews.state, total: count() })
    .from(applicationReviews)
    .groupBy(applicationReviews.state);

  const totals: Record<ReviewState, number> = {
    assigned: 0,
    in_review: 0,
    info_requested: 0,
    completed: 0,
  };
  for (const row of rows) {
    totals[row.state] = Number(row.total);
  }
  return totals;
}
