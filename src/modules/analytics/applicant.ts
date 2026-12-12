/**
 * Applicant analytics: the signed-in person's own preparation record.
 *
 * Scope is the user id from the session, applied inside every query. Another
 * person's application, document or evaluation is unreachable here because the
 * query never asks for it. Only counts and statuses are returned: note text,
 * document contents and reviewer comments are not analytics.
 *
 * Preparation progress is a measure of tasks completed. It is not, and is never
 * labelled as, a probability of funding.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicantProfiles,
  applicationChecklistItems,
  applications,
  documents,
  eligibilityEvaluations,
  opportunities,
  savedOpportunities,
} from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';
import { APPLICATION_STATUS_LABELS, APPLICATION_STATUSES } from '@/modules/workspace/status';
import type { CohortRow } from './privacy';
import type { AnalyticsRange } from './range';

export type ApplicantDeadline = {
  applicationId: string;
  title: string;
  slug: string;
  status: string;
  dueAt: Date;
};

export type ApplicantAnalytics = {
  applications: {
    total: number;
    active: number;
    submitted: number;
    outcomesRecorded: number;
    createdInRange: number;
    byStatus: CohortRow[];
  };
  deadlines: {
    overdue: number;
    next14Days: number;
    next30Days: number;
    upcoming: ApplicantDeadline[];
  };
  checklist: {
    items: number;
    done: number;
    percent: number | null;
    applicationsWithOutstanding: number;
  };
  saved: { total: number; addedInRange: number };
  eligibility: { evaluations: number; byOutcome: CohortRow[] };
  documents: { total: number; byCategory: CohortRow[] };
};

const OUTCOME_LABELS: Record<string, string> = {
  meets: 'Meets stated requirements',
  unknown: 'Unknown requirements',
  needs_review: 'Needs review',
  conflicts: 'Stated conflict',
};

export async function loadApplicantAnalytics(
  db: AppDatabase,
  input: { actor: Actor; range: AnalyticsRange; now?: Date },
): Promise<ApplicantAnalytics> {
  const now = input.now ?? new Date();
  const { range, actor } = input;
  const userId = actor.userId;

  const scope = and(
    eq(applications.applicantUserId, userId),
    isNull(applications.organisationId),
    isNull(applications.deletedAt),
  );
  const inRange = (column: typeof applications.createdAt) =>
    range.start
      ? sql`${column} >= ${range.start} and ${column} < ${range.endExclusive}`
      : sql`true`;

  const [applicationTotals] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${applications.status}::text in ('draft','preparing','ready_for_review','submitted','under_review','shortlisted'))::int`,
      submitted: sql<number>`count(*) filter (where ${applications.status}::text in ('submitted','under_review','shortlisted','awarded','rejected'))::int`,
      outcomesRecorded: sql<number>`count(*) filter (where ${applications.status}::text in ('awarded','rejected','withdrawn'))::int`,
      createdInRange: sql<number>`count(*) filter (where ${inRange(applications.createdAt)})::int`,
    })
    .from(applications)
    .where(scope);

  const statusRows = await db
    .select({ status: applications.status, total: sql<number>`count(*)::int` })
    .from(applications)
    .where(scope)
    .groupBy(applications.status);

  const byStatus: CohortRow[] = APPLICATION_STATUSES.filter((status) =>
    statusRows.some((row) => row.status === status),
  ).map((status) => ({
    key: status,
    label: APPLICATION_STATUS_LABELS[status] ?? status,
    count: Number(statusRows.find((row) => row.status === status)?.total ?? 0),
  }));

  const dueAt = sql`coalesce(${applications.internalDeadlineAt}, ${opportunities.closesAt})`;

  const [deadlineTotals] = await db
    .select({
      overdue: sql<number>`count(*) filter (where ${dueAt} < ${now})::int`,
      next14: sql<number>`count(*) filter (where ${dueAt} >= ${now} and ${dueAt} < ${new Date(now.getTime() + 14 * 86_400_000)})::int`,
      next30: sql<number>`count(*) filter (where ${dueAt} >= ${now} and ${dueAt} < ${new Date(now.getTime() + 30 * 86_400_000)})::int`,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(
      and(
        scope,
        sql`${applications.status}::text in ('draft','preparing','ready_for_review')`,
        sql`${dueAt} is not null`,
      ),
    );

  const upcomingRows = await db
    .select({
      applicationId: applications.id,
      title: opportunities.title,
      slug: opportunities.slug,
      status: applications.status,
      dueAt,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(
      and(
        scope,
        sql`${applications.status}::text in ('draft','preparing','ready_for_review')`,
        sql`${dueAt} is not null`,
        sql`${dueAt} >= ${now}`,
      ),
    )
    .orderBy(dueAt)
    .limit(10);

  const [checklistTotals] = await db
    .select({
      items: sql<number>`count(*)::int`,
      done: sql<number>`count(*) filter (where ${applicationChecklistItems.isDone})::int`,
      withOutstanding: sql<number>`count(distinct ${applicationChecklistItems.applicationId}) filter (where not ${applicationChecklistItems.isDone} and ${applicationChecklistItems.isMandatory})::int`,
    })
    .from(applicationChecklistItems)
    .innerJoin(applications, eq(applications.id, applicationChecklistItems.applicationId))
    .where(scope);

  const items = Number(checklistTotals?.items ?? 0);
  const done = Number(checklistTotals?.done ?? 0);

  const [savedTotals] = await db
    .select({
      total: sql<number>`count(*)::int`,
      addedInRange: sql<number>`count(*) filter (where ${range.start ? sql`${savedOpportunities.createdAt} >= ${range.start} and ${savedOpportunities.createdAt} < ${range.endExclusive}` : sql`true`})::int`,
    })
    .from(savedOpportunities)
    .where(and(eq(savedOpportunities.userId, userId), isNull(savedOpportunities.organisationId)));

  const personalProfiles = db
    .select({ id: applicantProfiles.id })
    .from(applicantProfiles)
    .where(and(eq(applicantProfiles.userId, userId), isNull(applicantProfiles.organisationId)));

  const evaluationRows = await db
    .select({
      outcome: eligibilityEvaluations.outcome,
      total: sql<number>`count(*)::int`,
    })
    .from(eligibilityEvaluations)
    .where(inArray(eligibilityEvaluations.profileId, personalProfiles))
    .groupBy(eligibilityEvaluations.outcome);

  const [documentTotals] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(documents)
    .where(and(eq(documents.ownerUserId, userId), isNull(documents.organisationId)));

  const documentCategoryRows = await db
    .select({
      key: sql<string>`${documents.category}::text`,
      total: sql<number>`count(*)::int`,
    })
    .from(documents)
    .where(and(eq(documents.ownerUserId, userId), isNull(documents.organisationId)))
    .groupBy(documents.category)
    .orderBy(sql`count(*) desc`);

  const evaluations = evaluationRows.reduce((sum, row) => sum + Number(row.total), 0);

  return {
    applications: {
      total: Number(applicationTotals?.total ?? 0),
      active: Number(applicationTotals?.active ?? 0),
      submitted: Number(applicationTotals?.submitted ?? 0),
      outcomesRecorded: Number(applicationTotals?.outcomesRecorded ?? 0),
      createdInRange: Number(applicationTotals?.createdInRange ?? 0),
      byStatus,
    },
    deadlines: {
      overdue: Number(deadlineTotals?.overdue ?? 0),
      next14Days: Number(deadlineTotals?.next14 ?? 0),
      next30Days: Number(deadlineTotals?.next30 ?? 0),
      upcoming: upcomingRows.map((row) => ({
        applicationId: row.applicationId,
        title: row.title,
        slug: row.slug,
        status: row.status,
        dueAt: row.dueAt as Date,
      })),
    },
    checklist: {
      items,
      done,
      percent: items > 0 ? Math.round((done / items) * 100) : null,
      applicationsWithOutstanding: Number(checklistTotals?.withOutstanding ?? 0),
    },
    saved: {
      total: Number(savedTotals?.total ?? 0),
      addedInRange: Number(savedTotals?.addedInRange ?? 0),
    },
    eligibility: {
      evaluations,
      byOutcome: evaluationRows.map((row) => ({
        key: row.outcome,
        label: OUTCOME_LABELS[row.outcome] ?? row.outcome,
        count: Number(row.total),
      })),
    },
    documents: {
      total: Number(documentTotals?.total ?? 0),
      byCategory: documentCategoryRows.map((row) => ({
        key: row.key,
        label: row.key.replace(/_/g, ' '),
        count: Number(row.total),
      })),
    },
  };
}
