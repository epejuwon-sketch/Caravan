/**
 * Provider dashboard and reporting.
 *
 * Every number is counted from rows that exist. Nothing here estimates a success
 * rate, invents a funding total or mixes a provider decision with CARAVAN's own
 * internal review.
 */
import { and, asc, desc, eq, inArray, isNull, isNotNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  opportunities,
  organisations,
  providerDecisions,
  providerReviewers,
} from '@/server/db/schema';
import type { ProviderDecision } from '@/server/db/schema/enums';
import type { Actor } from '@/modules/identity/permissions';
import { getProviderContext, type ProviderContext } from './access';

export type ProviderDashboard = {
  context: ProviderContext;
  programmes: {
    total: number;
    drafts: number;
    awaitingReview: number;
    published: number;
    rejected: number;
    withdrawn: number;
    expired: number;
  };
  applications: {
    total: number;
    preparing: number;
    submitted: number;
    archived: number;
    withDecision: number;
    assignedToMe: number;
    unassigned: number;
  };
  decisions: Record<ProviderDecision, number>;
  upcomingDeadlines: { id: string; title: string; closesAt: Date }[];
  recentProgrammes: {
    id: string;
    title: string;
    publicationStatus: string;
    verificationStatus: string;
    updatedAt: Date;
  }[];
};

const EMPTY_DECISIONS: Record<ProviderDecision, number> = {
  received: 0,
  under_review: 0,
  information_requested: 0,
  shortlisted: 0,
  awarded: 0,
  rejected: 0,
  withdrawn: 0,
};

export async function loadProviderDashboard(
  db: AppDatabase,
  input: { actor: Actor; organisationSlug: string; now?: Date },
): Promise<ProviderDashboard | null> {
  const context = await getProviderContext(
    db,
    input.actor,
    input.organisationSlug,
    'provider.read',
  );
  if (!context) return null;

  const now = input.now ?? new Date();
  const programmeRows = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      publicationStatus: opportunities.publicationStatus,
      verificationStatus: opportunities.verificationStatus,
      closesAt: opportunities.closesAt,
      updatedAt: opportunities.updatedAt,
    })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.ownerOrganisationId, context.organisation.id),
        isNull(opportunities.deletedAt),
      ),
    )
    .orderBy(desc(opportunities.updatedAt));

  const programmes = {
    total: programmeRows.length,
    drafts: 0,
    awaitingReview: 0,
    published: 0,
    rejected: 0,
    withdrawn: 0,
    expired: 0,
  };
  for (const row of programmeRows) {
    if (row.publicationStatus === 'draft') programmes.drafts += 1;
    if (row.publicationStatus === 'in_review') programmes.awaitingReview += 1;
    if (row.publicationStatus === 'published') programmes.published += 1;
    if (row.publicationStatus === 'rejected') programmes.rejected += 1;
    if (row.publicationStatus === 'withdrawn') programmes.withdrawn += 1;
    if (row.publicationStatus === 'expired') programmes.expired += 1;
  }

  const programmeIds = programmeRows.map((row) => row.id);
  const applicationRows =
    programmeIds.length === 0
      ? []
      : await db
          .select({
            id: applications.id,
            status: applications.status,
            archivedAt: applications.archivedAt,
          })
          .from(applications)
          .where(
            and(inArray(applications.opportunityId, programmeIds), isNull(applications.deletedAt)),
          );

  const applicationIds = applicationRows.map((row) => row.id);

  const assignments =
    applicationIds.length === 0
      ? []
      : await db
          .select({
            applicationId: providerReviewers.applicationId,
            userId: providerReviewers.userId,
          })
          .from(providerReviewers)
          .where(
            and(
              inArray(providerReviewers.applicationId, applicationIds),
              isNull(providerReviewers.removedAt),
            ),
          );

  const decisions =
    applicationIds.length === 0
      ? []
      : await db
          .select({
            applicationId: providerDecisions.applicationId,
            decision: providerDecisions.decision,
          })
          .from(providerDecisions)
          .where(inArray(providerDecisions.applicationId, applicationIds));

  const counts = { ...EMPTY_DECISIONS };
  const decidedApplications = new Set<string>();
  for (const row of decisions) {
    counts[row.decision] += 1;
    decidedApplications.add(row.applicationId);
  }

  const assigned = new Set(assignments.map((row) => row.applicationId));
  const mine = assignments.filter((row) => row.userId === input.actor.userId).length;

  const upcomingDeadlines = programmeRows
    .filter(
      (row) =>
        row.closesAt !== null &&
        row.closesAt.getTime() > now.getTime() &&
        row.publicationStatus === 'published',
    )
    .sort((a, b) => (a.closesAt as Date).getTime() - (b.closesAt as Date).getTime())
    .slice(0, 5)
    .map((row) => ({ id: row.id, title: row.title, closesAt: row.closesAt as Date }));

  return {
    context,
    programmes,
    applications: {
      total: applicationRows.length,
      preparing: applicationRows.filter((row) => !row.archivedAt && row.status === 'preparing')
        .length,
      submitted: applicationRows.filter((row) => row.status === 'submitted').length,
      archived: applicationRows.filter((row) => row.archivedAt !== null).length,
      withDecision: decidedApplications.size,
      assignedToMe: mine,
      unassigned: applicationRows.length - assigned.size,
    },
    decisions: counts,
    upcomingDeadlines,
    recentProgrammes: programmeRows.slice(0, 5),
  };
}

export type InstitutionOverviewRow = {
  organisationId: string;
  name: string;
  slug: string;
  type: string;
  role: string;
  applications: number;
  releasedDecisions: number;
  programmes: number;
};

/**
 * Institutions are ordinary organisations whose members receive funding. This
 * view reports their own activity; it never exposes another organisation's.
 */
export async function loadInstitutionOverview(
  db: AppDatabase,
  input: { actor: Actor },
): Promise<InstitutionOverviewRow[]> {
  const memberships = input.actor.memberships.filter(
    (membership) => membership.status === 'active',
  );
  if (memberships.length === 0) return [];

  const rows = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
    })
    .from(organisations)
    .where(
      and(
        inArray(
          organisations.id,
          memberships.map((membership) => membership.organisationId),
        ),
        isNull(organisations.deletedAt),
      ),
    )
    .orderBy(asc(organisations.name));

  const result: InstitutionOverviewRow[] = [];
  for (const row of rows) {
    const role =
      memberships.find((membership) => membership.organisationId === row.id)?.role ?? 'member';

    const applicationRows = await db
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.organisationId, row.id), isNull(applications.deletedAt)));

    const programmeRows = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(and(eq(opportunities.ownerOrganisationId, row.id), isNull(opportunities.deletedAt)));

    const released =
      applicationRows.length === 0
        ? 0
        : (
            await db
              .select({ id: providerDecisions.id })
              .from(providerDecisions)
              .where(
                and(
                  inArray(
                    providerDecisions.applicationId,
                    applicationRows.map((application) => application.id),
                  ),
                  isNotNull(providerDecisions.releasedAt),
                ),
              )
          ).length;

    result.push({
      organisationId: row.id,
      name: row.name,
      slug: row.slug,
      type: row.type,
      role,
      applications: applicationRows.length,
      releasedDecisions: released,
      programmes: programmeRows.length,
    });
  }

  return result;
}
