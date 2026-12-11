/**
 * Provider and funder reporting.
 *
 * Scoped to one provider account: the organisation id and provider id come from
 * `getProviderContext`, which re-reads membership and the claim on every call.
 * A provider sees counts for programmes it owns, never another provider's
 * records, and never an applicant's name or document.
 *
 * A provider decision is a decision about an application. It is not a payment:
 * "awarded" here means the provider recorded an award, and no disbursement is
 * inferred. CARAVAN's internal reviewer recommendation is a different table and
 * is never mixed into these figures.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationReviews,
  applications,
  opportunityCategories,
  opportunities,
  providerDecisions,
} from '@/server/db/schema';
import { getProviderContext, type ProviderContext } from '@/modules/provider/access';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import type { Actor } from '@/modules/identity/permissions';
import type { CohortRow } from './privacy';
import { chooseBucket, type AnalyticsRange } from './range';
import { rawRows } from './sql-rows';

export type ActivityPoint = { bucketStart: string; count: number };

export type ProviderAnalytics = {
  provider: {
    name: string;
    slug: string;
    organisationName: string;
    organisationSlug: string;
    verified: boolean;
  };
  programmes: {
    total: number;
    published: number;
    byPublicationStatus: CohortRow[];
    byCategory: CohortRow[];
  };
  applications: {
    total: number;
    receivedInRange: number;
    awaitingDecision: number;
    decidedInRange: number;
    byDecision: CohortRow[];
    byApplicantStatus: CohortRow[];
    underInternalReview: number;
  };
  activity: { bucket: 'day' | 'week' | 'month'; points: ActivityPoint[] };
};

const DECISION_LABELS: Record<string, string> = {
  received: 'Received',
  under_review: 'Under review',
  information_requested: 'Information requested',
  shortlisted: 'Shortlisted',
  awarded: 'Award recorded',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

const FINAL_DECISIONS = ['shortlisted', 'awarded', 'rejected', 'withdrawn'];

export async function loadProviderAnalytics(
  db: AppDatabase,
  input: { actor: Actor; organisationSlug: string; range: AnalyticsRange; now?: Date },
): Promise<ProviderAnalytics | null> {
  const context: ProviderContext | null = await getProviderContext(
    db,
    input.actor,
    input.organisationSlug,
    'provider.read',
    input.now,
  );
  if (!context) return null;

  const organisationId = context.organisation.id;
  const accountId = context.account.id;
  const { range } = input;

  const owned = and(
    eq(opportunities.ownerOrganisationId, organisationId),
    isNull(opportunities.deletedAt),
  );

  const [programmeStatusRows, categoryRows, applicationTotals] = await Promise.all([
    db
      .select({
        status: opportunities.publicationStatus,
        total: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .where(owned)
      .groupBy(opportunities.publicationStatus),
    db
      .select({
        key: sql<string>`coalesce(${opportunityCategories.slug}, 'uncategorised')`,
        label: sql<string>`coalesce(${opportunityCategories.name}, 'Uncategorised')`,
        total: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .leftJoin(opportunityCategories, eq(opportunityCategories.id, opportunities.categoryId))
      .where(owned)
      .groupBy(
        sql`coalesce(${opportunityCategories.slug}, 'uncategorised')`,
        sql`coalesce(${opportunityCategories.name}, 'Uncategorised')`,
      )
      .orderBy(sql`count(*) desc`)
      .limit(10),
    db
      .select({
        total: sql<number>`count(*)::int`,
        receivedInRange: sql<number>`count(*) filter (where ${
          range.start
            ? sql`${applications.createdAt} >= ${range.start} and ${applications.createdAt} < ${range.endExclusive}`
            : sql`true`
        })::int`,
        underInternalReview: sql<number>`count(*) filter (where ${applicationReviews.state}::text in ('assigned','in_review','info_requested'))::int`,
      })
      .from(applications)
      .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
      .leftJoin(applicationReviews, eq(applicationReviews.applicationId, applications.id))
      .where(and(owned, isNull(applications.deletedAt)))
      .then((rows) => rows[0]),
  ]);

  // The latest decision per application is what the applicant is waiting on;
  // an earlier "received" must not be counted as current state.
  const latestDecisionRows = await rawRows<{ decision: string; total: number }>(
    db,
    sql`select decision::text as decision, count(*)::int as total
        from (
          select distinct on (application_id) decision
          from provider_decisions
          where provider_account_id = ${accountId}
          order by application_id, created_at desc
        ) latest
        group by decision`,
  );

  const applicantStatusRows = await db
    .select({ status: applications.status, total: sql<number>`count(*)::int` })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(and(owned, isNull(applications.deletedAt)))
    .groupBy(applications.status);

  const [decidedInRangeRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(providerDecisions)
    .where(
      and(
        eq(providerDecisions.providerAccountId, accountId),
        range.start ? sql`${providerDecisions.createdAt} >= ${range.start}` : sql`true`,
        sql`${providerDecisions.createdAt} < ${range.endExclusive}`,
      ),
    );

  const bucket = chooseBucket(range);
  const seriesRows = await rawRows<{ bucket_start: string; total: number }>(
    db,
    sql`select to_char(date_trunc(${bucket}, ${applications.createdAt} at time zone ${range.timezone}), 'YYYY-MM-DD') as bucket_start,
               count(*)::int as total
        from applications
        inner join opportunities on opportunities.id = applications.opportunity_id
        where opportunities.owner_organisation_id = ${organisationId}
          and opportunities.deleted_at is null
          and applications.deleted_at is null
          ${range.start ? sql`and applications.created_at >= ${range.start}` : sql``}
          and applications.created_at < ${range.endExclusive}
        group by 1
        order by 1`,
  );

  const latest = new Map(latestDecisionRows.map((row) => [row.decision, Number(row.total)]));
  const decidedApplications = FINAL_DECISIONS.reduce(
    (sum, decision) => sum + (latest.get(decision) ?? 0),
    0,
  );
  const totalApplications = Number(applicationTotals?.total ?? 0);
  const awaitingDecision = Math.max(totalApplications - decidedApplications, 0);

  return {
    provider: {
      name: context.provider.name,
      slug: context.provider.slug,
      organisationName: context.organisation.name,
      organisationSlug: context.organisation.slug,
      verified: context.verified,
    },
    programmes: {
      total: programmeStatusRows.reduce((sum, row) => sum + Number(row.total), 0),
      published: Number(programmeStatusRows.find((row) => row.status === 'published')?.total ?? 0),
      byPublicationStatus: programmeStatusRows.map((row) => ({
        key: row.status,
        label: row.status.replace(/_/g, ' '),
        count: Number(row.total),
      })),
      byCategory: categoryRows.map((row) => ({
        key: row.key,
        label: row.label,
        count: Number(row.total),
      })),
    },
    applications: {
      total: totalApplications,
      receivedInRange: Number(applicationTotals?.receivedInRange ?? 0),
      awaitingDecision,
      decidedInRange: Number(decidedInRangeRow?.total ?? 0),
      byDecision: (
        [
          'received',
          'under_review',
          'information_requested',
          'shortlisted',
          'awarded',
          'rejected',
          'withdrawn',
        ] as const
      )
        .filter((decision) => (latest.get(decision) ?? 0) > 0)
        .map((decision) => ({
          key: decision,
          label: DECISION_LABELS[decision] ?? decision,
          count: latest.get(decision) ?? 0,
        })),
      byApplicantStatus: applicantStatusRows.map((row) => ({
        key: row.status,
        label: APPLICATION_STATUS_LABELS[row.status] ?? row.status,
        count: Number(row.total),
      })),
      underInternalReview: Number(applicationTotals?.underInternalReview ?? 0),
    },
    activity: {
      bucket,
      points: seriesRows.map((row) => ({
        bucketStart: row.bucket_start,
        count: Number(row.total),
      })),
    },
  };
}
