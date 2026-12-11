/**
 * Organisation analytics.
 *
 * The organisation id is resolved from the slug and the actor's active
 * membership, then used as a filter inside every query. A member without
 * `org.applications.read` gets no application figures at all (null, not zero),
 * so the absence of a permission is visible in the response instead of looking
 * like an empty pipeline.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationReviewers,
  applicationReviews,
  applications,
  opportunities,
  organisationMembers,
  savedOpportunities,
  users,
} from '@/server/db/schema';
import {
  canOrganisation,
  getOrganisationRole,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import {
  getEffectiveEntitlements,
  type EffectiveEntitlements,
} from '@/modules/billing/entitlements';
import { APPLICATION_STATUSES, APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { REVIEW_STATE_LABELS } from '@/modules/reviews/state';
import type { CohortRow } from './privacy';
import type { AnalyticsRange } from './range';

export type ReviewerWorkloadRow = {
  userId: string;
  displayName: string;
  assigned: number;
  submitted: number;
};

export type OrganisationAnalytics = {
  organisation: { id: string; name: string; slug: string; role: string };
  applications: {
    total: number;
    active: number;
    submitted: number;
    outcomesRecorded: number;
    createdInRange: number;
    byStatus: CohortRow[];
  } | null;
  reviews: {
    total: number;
    open: number;
    completed: number;
    byState: CohortRow[];
    reviewers: ReviewerWorkloadRow[];
    pendingReviewerAssignments: number;
  } | null;
  programmes: {
    total: number;
    published: number;
    byPublicationStatus: CohortRow[];
  } | null;
  members: { total: number; active: number; invited: number; byRole: CohortRow[] } | null;
  saved: { total: number } | null;
  entitlements: {
    planCode: string;
    planName: string;
    entitlements: readonly string[];
    limits: Record<string, number | null>;
    fromSubscription: boolean;
  } | null;
};

export async function loadOrganisationAnalytics(
  db: AppDatabase,
  input: { actor: Actor; organisationSlug: string; range: AnalyticsRange; now?: Date },
): Promise<OrganisationAnalytics | null> {
  const organisation = await getOrganisationForActor(db, input.actor, input.organisationSlug);
  if (!organisation) return null;

  const role = getOrganisationRole(input.actor, organisation.id);
  if (!role || !isActiveOrganisationMember(input.actor, organisation.id)) return null;

  const organisationId = organisation.id;
  const { range } = input;
  const createdWithin = (column: typeof applications.createdAt) =>
    range.start
      ? sql`${column} >= ${range.start} and ${column} < ${range.endExclusive}`
      : sql`true`;

  const canReadApplications = canOrganisation(role, 'org.applications.read');
  const canReadReviews = canOrganisation(role, 'org.reviews.read');
  const canReadBilling = canOrganisation(role, 'org.billing.read');
  const canReadProgrammes = canOrganisation(role, 'provider.read');

  const applicationScope = and(
    eq(applications.organisationId, organisationId),
    isNull(applications.deletedAt),
  );

  const [applicationTotals, applicationStatusRows, memberRows, savedRow] = await Promise.all([
    canReadApplications
      ? db
          .select({
            total: sql<number>`count(*)::int`,
            active: sql<number>`count(*) filter (where ${applications.status}::text in ('draft','preparing','ready_for_review','submitted','under_review','shortlisted'))::int`,
            submitted: sql<number>`count(*) filter (where ${applications.status}::text in ('submitted','under_review','shortlisted','awarded','rejected'))::int`,
            outcomesRecorded: sql<number>`count(*) filter (where ${applications.status}::text in ('awarded','rejected','withdrawn'))::int`,
            createdInRange: sql<number>`count(*) filter (where ${createdWithin(applications.createdAt)})::int`,
          })
          .from(applications)
          .where(applicationScope)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
    canReadApplications
      ? db
          .select({ status: applications.status, total: sql<number>`count(*)::int` })
          .from(applications)
          .where(applicationScope)
          .groupBy(applications.status)
      : Promise.resolve([]),
    db
      .select({
        role: organisationMembers.role,
        status: organisationMembers.status,
        total: sql<number>`count(*)::int`,
      })
      .from(organisationMembers)
      .where(eq(organisationMembers.organisationId, organisationId))
      .groupBy(organisationMembers.role, organisationMembers.status),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(savedOpportunities)
      .where(eq(savedOpportunities.organisationId, organisationId)),
  ]);

  const reviewScope = eq(applicationReviews.organisationId, organisationId);

  const [reviewTotals, reviewStateRows, reviewerRows, pendingAssignments] = await Promise.all([
    canReadReviews
      ? db
          .select({
            total: sql<number>`count(*)::int`,
            open: sql<number>`count(*) filter (where ${applicationReviews.state}::text <> 'completed')::int`,
            completed: sql<number>`count(*) filter (where ${applicationReviews.state}::text = 'completed')::int`,
          })
          .from(applicationReviews)
          .where(reviewScope)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
    canReadReviews
      ? db
          .select({ state: applicationReviews.state, total: sql<number>`count(*)::int` })
          .from(applicationReviews)
          .where(reviewScope)
          .groupBy(applicationReviews.state)
      : Promise.resolve([]),
    canReadReviews
      ? db
          .select({
            userId: applicationReviewers.userId,
            displayName: users.displayName,
            assigned: sql<number>`count(*)::int`,
            submitted: sql<number>`count(*) filter (where ${applicationReviewers.submittedAt} is not null)::int`,
          })
          .from(applicationReviewers)
          .innerJoin(applicationReviews, eq(applicationReviews.id, applicationReviewers.reviewId))
          .innerJoin(users, eq(users.id, applicationReviewers.userId))
          .where(and(reviewScope, isNull(applicationReviewers.removedAt)))
          .groupBy(applicationReviewers.userId, users.displayName)
          .orderBy(sql`count(*) desc`)
      : Promise.resolve([]),
    canReadReviews
      ? db
          .select({ total: sql<number>`count(*)::int` })
          .from(applicationReviewers)
          .innerJoin(applicationReviews, eq(applicationReviews.id, applicationReviewers.reviewId))
          .where(
            and(
              reviewScope,
              isNull(applicationReviewers.removedAt),
              isNull(applicationReviewers.submittedAt),
            ),
          )
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);

  const programmeRows = canReadProgrammes
    ? await db
        .select({
          status: opportunities.publicationStatus,
          total: sql<number>`count(*)::int`,
        })
        .from(opportunities)
        .where(
          and(
            eq(opportunities.ownerOrganisationId, organisationId),
            isNull(opportunities.deletedAt),
          ),
        )
        .groupBy(opportunities.publicationStatus)
    : [];

  const entitlements: EffectiveEntitlements | null = canReadBilling
    ? await getEffectiveEntitlements(db, { organisationId, now: input.now })
    : null;

  const statusCount = (status: string) =>
    Number(applicationStatusRows.find((row) => row.status === status)?.total ?? 0);

  return {
    organisation: {
      id: organisation.id,
      name: organisation.name,
      slug: organisation.slug,
      role,
    },
    applications: canReadApplications
      ? {
          total: Number(applicationTotals?.total ?? 0),
          active: Number(applicationTotals?.active ?? 0),
          submitted: Number(applicationTotals?.submitted ?? 0),
          outcomesRecorded: Number(applicationTotals?.outcomesRecorded ?? 0),
          createdInRange: Number(applicationTotals?.createdInRange ?? 0),
          byStatus: APPLICATION_STATUSES.filter((status) => statusCount(status) > 0).map(
            (status) => ({
              key: status,
              label: APPLICATION_STATUS_LABELS[status] ?? status,
              count: statusCount(status),
            }),
          ),
        }
      : null,
    reviews: canReadReviews
      ? {
          total: Number(reviewTotals?.total ?? 0),
          open: Number(reviewTotals?.open ?? 0),
          completed: Number(reviewTotals?.completed ?? 0),
          byState: reviewStateRows.map((row) => ({
            key: row.state,
            label: REVIEW_STATE_LABELS[row.state] ?? row.state,
            count: Number(row.total),
          })),
          reviewers: reviewerRows.map((row) => ({
            userId: row.userId,
            displayName: row.displayName,
            assigned: Number(row.assigned),
            submitted: Number(row.submitted),
          })),
          pendingReviewerAssignments: Number(pendingAssignments?.total ?? 0),
        }
      : null,
    programmes: canReadProgrammes
      ? {
          total: programmeRows.reduce((sum, row) => sum + Number(row.total), 0),
          published: Number(programmeRows.find((row) => row.status === 'published')?.total ?? 0),
          byPublicationStatus: programmeRows.map((row) => ({
            key: row.status,
            label: row.status.replace(/_/g, ' '),
            count: Number(row.total),
          })),
        }
      : null,
    members: {
      total: memberRows.reduce((sum, row) => sum + Number(row.total), 0),
      active: memberRows
        .filter((row) => row.status === 'active')
        .reduce((sum, row) => sum + Number(row.total), 0),
      invited: memberRows
        .filter((row) => row.status === 'invited')
        .reduce((sum, row) => sum + Number(row.total), 0),
      byRole: ['owner', 'admin', 'reviewer', 'member'].map((roleKey) => ({
        key: roleKey,
        label: roleKey,
        count: memberRows
          .filter((row) => row.role === roleKey && row.status === 'active')
          .reduce((sum, row) => sum + Number(row.total), 0),
      })),
    },
    saved: { total: Number(savedRow[0]?.total ?? 0) },
    entitlements: entitlements
      ? {
          planCode: entitlements.plan.code,
          planName: entitlements.plan.name,
          entitlements: entitlements.entitlements,
          limits: entitlements.limits as Record<string, number | null>,
          fromSubscription: entitlements.fromSubscription,
        }
      : null,
  };
}
