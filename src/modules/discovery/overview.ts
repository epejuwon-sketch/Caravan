import "server-only";

import { desc, eq, sql } from "drizzle-orm";

import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  discoveryCandidates,
  discoveryRuns,
  discoverySources,
  opportunities,
} from "@/modules/database/schema";
import { requireReviewer } from "@/modules/review/authorisation";

/**
 * Discovery overview.
 *
 * Every number here is a count over real rows. There are no placeholders and no
 * "last 30 days" trend lines invented from a seed value: if the table is empty
 * the figure is zero, and the dashboard says so.
 */

export interface DiscoveryOverview {
  readonly sources: {
    readonly total: number;
    readonly byStatus: readonly { readonly status: string; readonly count: number }[];
    readonly activeApproved: number;
    readonly awaitingGovernance: number;
    readonly neverRetrieved: number;
  };
  readonly runs: {
    readonly total: number;
    readonly byStatus: readonly { readonly status: string; readonly count: number }[];
    readonly lastCompletedAt: Date | null;
    readonly last7Days: number;
    readonly failures7Days: number;
    readonly newCandidates7Days: number;
  };
  readonly candidates: {
    readonly total: number;
    readonly byStatus: readonly { readonly status: string; readonly count: number }[];
    readonly awaitingReview: number;
  };
  readonly opportunities: {
    readonly byStatus: readonly { readonly status: string; readonly count: number }[];
    readonly published: number;
    readonly draft: number;
    readonly expiredOrWithdrawn: number;
  };
  /**
   * What the scheduler is doing, told from records rather than configuration
   * alone: a schedule that has never run is "configured", not "working".
   */
  readonly scheduler: {
    readonly scheduledRuns: number;
    readonly lastScheduledAt: Date | null;
    readonly scheduledFailures7Days: number;
    readonly dueNow: number;
    readonly overdue: number;
  };
  readonly coverage: {
    readonly countries: readonly { readonly code: string; readonly count: number }[];
    readonly instruments: readonly {
      readonly instrument: string;
      readonly count: number;
    }[];
  };
  readonly recentRuns: readonly {
    readonly id: string;
    readonly sourceId: string;
    readonly sourceName: string | null;
    readonly status: string;
    readonly trigger: string;
    readonly startedAt: Date | null;
    readonly finishedAt: Date | null;
    readonly retrievedCount: number;
    readonly extractedCount: number;
    readonly draftCount: number;
    readonly duplicateCount: number;
    readonly failedCount: number;
    readonly errorSummary: string | null;
  }[];
}

function rowsOf<T>(result: unknown): readonly T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown }).rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

export async function discoveryOverview(
  db: Database,
  actor: Actor,
): Promise<DiscoveryOverview> {
  await requireReviewer(db, actor, "source.read");

  const [
    sourceStatus,
    sourceTotals,
    runStatus,
    runTotals,
    candidateStatus,
    opportunityStatus,
    scheduledRuns,
    sourceFreshness,
  ] = await Promise.all([
    db
      .select({ status: discoverySources.status, count: sql<number>`count(*)::int` })
      .from(discoverySources)
      .groupBy(discoverySources.status)
      .orderBy(discoverySources.status),
    db
      .select({
        total: sql<number>`count(*)::int`,
        activeApproved: sql<number>`count(*) filter (
            where ${discoverySources.status} = 'active'
              and ${discoverySources.termsReviewStatus} = 'permitted'
              and ${discoverySources.robotsReviewStatus} = 'permitted'
          )::int`,
        awaitingGovernance: sql<number>`count(*) filter (
            where ${discoverySources.status} in ('discovered', 'under_review')
          )::int`,
        neverRetrieved: sql<number>`count(*) filter (where ${discoverySources.lastSuccessAt} is null)::int`,
      })
      .from(discoverySources),
    db
      .select({ status: discoveryRuns.status, count: sql<number>`count(*)::int` })
      .from(discoveryRuns)
      .groupBy(discoveryRuns.status)
      .orderBy(discoveryRuns.status),
    db
      .select({
        total: sql<number>`count(*)::int`,
        lastCompletedAt: sql<Date | null>`max(${discoveryRuns.finishedAt}) filter (where ${discoveryRuns.status} in ('succeeded', 'partial'))`,
        last7Days: sql<number>`count(*) filter (where ${discoveryRuns.createdAt} > now() - interval '7 days')::int`,
        failures7Days: sql<number>`count(*) filter (where ${discoveryRuns.status} = 'failed' and ${discoveryRuns.createdAt} > now() - interval '7 days')::int`,
        newCandidates7Days: sql<number>`coalesce(sum(${discoveryRuns.draftCount}) filter (where ${discoveryRuns.createdAt} > now() - interval '7 days'), 0)::int`,
      })
      .from(discoveryRuns),
    db
      .select({ status: discoveryCandidates.status, count: sql<number>`count(*)::int` })
      .from(discoveryCandidates)
      .groupBy(discoveryCandidates.status)
      .orderBy(discoveryCandidates.status),
    db
      .select({ status: opportunities.status, count: sql<number>`count(*)::int` })
      .from(opportunities)
      .groupBy(opportunities.status)
      .orderBy(opportunities.status),
    db
      .select({
        total: sql<number>`count(*)::int`,
        lastCompletedAt: sql<Date | null>`max(${discoveryRuns.finishedAt}) filter (where ${discoveryRuns.status} in ('succeeded', 'partial'))`,
        failures7Days: sql<number>`count(*) filter (where ${discoveryRuns.status} = 'failed' and ${discoveryRuns.createdAt} > now() - interval '7 days')::int`,
      })
      .from(discoveryRuns)
      .where(eq(discoveryRuns.trigger, "schedule")),
    db
      .select({
        // Due: active and never attempted, or the polling interval has elapsed.
        dueNow: sql<number>`count(*) filter (
            where ${discoverySources.status} = 'active'
              and (
                ${discoverySources.lastAttemptAt} is null
                or ${discoverySources.lastAttemptAt}
                  + make_interval(mins => ${discoverySources.pollingIntervalMinutes}) <= now()
              )
          )::int`,
        // Overdue: a source that used to answer has now missed two cycles.
        overdue: sql<number>`count(*) filter (
            where ${discoverySources.status} = 'active'
              and ${discoverySources.lastSuccessAt} is not null
              and ${discoverySources.lastSuccessAt}
                + make_interval(mins => 2 * ${discoverySources.pollingIntervalMinutes}) <= now()
          )::int`,
      })
      .from(discoverySources),
  ]);

  const countries = await db.execute(sql`
    select oc.country_code as code, count(*)::int as count
    from opportunity_countries oc
    join opportunities o on o.id = oc.opportunity_id
    group by oc.country_code
    order by count desc, oc.country_code asc
  `);

  const instruments = await db.execute(sql`
    select coalesce(o.opportunity_type::text, 'unspecified') as instrument, count(*)::int as count
    from opportunities o
    group by 1
    order by count desc, 1 asc
  `);

  const scheduled = scheduledRuns[0] ?? {
    total: 0,
    lastCompletedAt: null,
    failures7Days: 0,
  };
  const freshness = sourceFreshness[0] ?? { dueNow: 0, overdue: 0 };

  const recentRuns = await db
    .select({
      id: discoveryRuns.id,
      sourceId: discoveryRuns.sourceId,
      sourceName: discoverySources.name,
      status: discoveryRuns.status,
      trigger: discoveryRuns.trigger,
      startedAt: discoveryRuns.startedAt,
      finishedAt: discoveryRuns.finishedAt,
      retrievedCount: discoveryRuns.retrievedCount,
      extractedCount: discoveryRuns.extractedCount,
      draftCount: discoveryRuns.draftCount,
      duplicateCount: discoveryRuns.duplicateCount,
      failedCount: discoveryRuns.failedCount,
      errorSummary: discoveryRuns.errorSummary,
    })
    .from(discoveryRuns)
    .leftJoin(discoverySources, eq(discoverySources.id, discoveryRuns.sourceId))
    .orderBy(desc(discoveryRuns.createdAt))
    .limit(15);

  const statusCount = (
    rows: readonly { readonly status: string; readonly count: number }[],
    value: string,
  ) => rows.find((row) => row.status === value)?.count ?? 0;

  const totals = sourceTotals[0] ?? {
    total: 0,
    activeApproved: 0,
    awaitingGovernance: 0,
    neverRetrieved: 0,
  };
  const runs = runTotals[0] ?? {
    total: 0,
    lastCompletedAt: null,
    last7Days: 0,
    failures7Days: 0,
    newCandidates7Days: 0,
  };

  return {
    sources: {
      total: totals.total,
      byStatus: sourceStatus,
      activeApproved: totals.activeApproved,
      awaitingGovernance: totals.awaitingGovernance,
      neverRetrieved: totals.neverRetrieved,
    },
    runs: {
      total: runs.total,
      byStatus: runStatus,
      lastCompletedAt: runs.lastCompletedAt ? new Date(runs.lastCompletedAt) : null,
      last7Days: runs.last7Days,
      failures7Days: runs.failures7Days,
      newCandidates7Days: runs.newCandidates7Days,
    },
    scheduler: {
      scheduledRuns: scheduled.total,
      lastScheduledAt: scheduled.lastCompletedAt
        ? new Date(scheduled.lastCompletedAt)
        : null,
      scheduledFailures7Days: scheduled.failures7Days,
      dueNow: freshness.dueNow,
      overdue: freshness.overdue,
    },
    candidates: {
      total: candidateStatus.reduce((sum, row) => sum + row.count, 0),
      byStatus: candidateStatus,
      awaitingReview: statusCount(candidateStatus, "new"),
    },
    opportunities: {
      byStatus: opportunityStatus,
      published: statusCount(opportunityStatus, "published"),
      draft: statusCount(opportunityStatus, "draft"),
      expiredOrWithdrawn:
        statusCount(opportunityStatus, "expired") +
        statusCount(opportunityStatus, "withdrawn"),
    },
    coverage: {
      countries: rowsOf<{ code: string; count: number }>(countries),
      instruments: rowsOf<{ instrument: string; count: number }>(instruments),
    },
    recentRuns,
  };
}
