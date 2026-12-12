/**
 * Platform operations analytics.
 *
 * Every figure is a count over stored rows. There are no projections, targets or
 * inferred totals. Two rules are enforced here rather than in the page:
 *
 * - Money is only reported from rows that prove money moved: a
 *   `payment_transactions` row with status `succeeded`, less `reversed`, less
 *   succeeded refunds. Payment *attempts* are reported separately and are never
 *   added to revenue.
 * - Figures are per currency. There is no FX layer, so amounts in different
 *   currencies are never added together.
 *
 * Recurring revenue is deliberately absent: the system stores a contracted
 * price per subscription, not a revenue schedule, so an MRR figure would be an
 * invented number.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicationReviews,
  applications,
  auditEvents,
  ingestionCandidates,
  invoices,
  opportunities,
  opportunitySources,
  organisationMembers,
  organisations,
  paymentAttempts,
  paymentTransactions,
  providerAccounts,
  refunds,
  subscriptions,
  users,
} from '@/server/db/schema';
import { canPlatform, type Actor } from '@/modules/identity/permissions';
import { chooseBucket, type AnalyticsRange } from './range';
import { rawRows } from './sql-rows';
import type { CohortRow } from './privacy';

export type CurrencyMoneyRow = {
  currencyCode: string;
  /** Confirmed money in, in minor units. */
  verifiedMinor: number;
  reversedMinor: number;
  refundedMinor: number;
  netMinor: number;
};

export type PlatformAnalytics = {
  catalogue: {
    published: number;
    sourcesVerified: number;
    sourcesUnverified: number;
    sourcesPendingReview: number;
    sourcesStale: number;
    opportunitiesAwaitingReview: number;
    expiredButPublished: number;
    ingestionCandidatesPending: number;
  };
  people: {
    users: { total: number; active: number; suspended: number; byRole: CohortRow[] };
    organisations: { total: number; verified: number; byType: CohortRow[] };
    memberships: { active: number };
  };
  workflows: {
    applicationReviews: { open: number; completed: number; byState: CohortRow[] };
    providerVerificationsPending: number;
    applications: { total: number; createdInRange: number; byStatus: CohortRow[] };
  };
  finance: {
    subscriptionsByStatus: CohortRow[];
    invoicesByStatus: CohortRow[];
    attemptsInRange: CohortRow[];
    transactions: { count: number; byCurrency: CurrencyMoneyRow[] };
    refundsSucceeded: { count: number; byCurrency: CurrencyMoneyRow[] };
  } | null;
  activity: {
    bucket: 'day' | 'week' | 'month';
    totalInRange: number;
    points: { bucketStart: string; count: number }[];
  };
};

function toCount(value: unknown): number {
  return Number(value ?? 0);
}

/**
 * `sum(bigint)` arrives as a string. A figure beyond `Number.MAX_SAFE_INTEGER`
 * is not silently rounded: it is reported as null so the page can say the value
 * is out of display range rather than show a wrong number.
 */
export function parseMinorSum(value: unknown): number | null {
  if (value === null || value === undefined) return 0;
  const asNumber = Number(value);
  return Number.isSafeInteger(asNumber) ? asNumber : null;
}

export async function loadPlatformAnalytics(
  db: AppDatabase,
  input: { actor: Actor; range: AnalyticsRange; now?: Date },
): Promise<PlatformAnalytics> {
  const now = input.now ?? new Date();
  const { range } = input;
  const staleBefore = new Date(now.getTime() - 30 * 86_400_000);
  const includeFinance = canPlatform(input.actor.platformRole, 'platform.billing.manage');

  const [
    catalogueRow,
    sourceRows,
    userRows,
    organisationRows,
    membershipRow,
    reviewRows,
    providerPendingRow,
    applicationTotals,
    applicationStatusRows,
    subscriptionRows,
    invoiceRows,
    attemptRows,
    transactionRows,
    refundRows,
  ] = await Promise.all([
    db
      .select({
        published: sql<number>`count(*) filter (where ${opportunities.publicationStatus}::text = 'published')::int`,
        awaitingReview: sql<number>`count(*) filter (where ${opportunities.publicationStatus}::text = 'in_review')::int`,
        expiredPublished: sql<number>`count(*) filter (where ${opportunities.publicationStatus}::text = 'published' and ${opportunities.closesAt} is not null and ${opportunities.closesAt} < ${now})::int`,
      })
      .from(opportunities)
      .where(isNull(opportunities.deletedAt))
      .then((rows) => rows[0]),
    db
      .select({
        status: opportunitySources.verificationStatus,
        total: sql<number>`count(*)::int`,
        stale: sql<number>`count(*) filter (where ${opportunitySources.lastSuccessAt} is null or ${opportunitySources.lastSuccessAt} < ${staleBefore})::int`,
      })
      .from(opportunitySources)
      .where(eq(opportunitySources.isActive, true))
      .groupBy(opportunitySources.verificationStatus),
    db
      .select({ status: users.status, role: users.platformRole, total: sql<number>`count(*)::int` })
      .from(users)
      .groupBy(users.status, users.platformRole),
    db
      .select({
        type: organisations.type,
        verified: sql<number>`count(*) filter (where ${organisations.verifiedAt} is not null)::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(organisations)
      .where(isNull(organisations.deletedAt))
      .groupBy(organisations.type),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(organisationMembers)
      .where(eq(organisationMembers.status, 'active'))
      .then((rows) => rows[0]),
    db
      .select({ state: applicationReviews.state, total: sql<number>`count(*)::int` })
      .from(applicationReviews)
      .groupBy(applicationReviews.state),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(providerAccounts)
      .where(eq(providerAccounts.status, 'pending_review'))
      .then((rows) => rows[0]),
    db
      .select({
        total: sql<number>`count(*)::int`,
        createdInRange: sql<number>`count(*) filter (where ${
          range.start
            ? sql`${applications.createdAt} >= ${range.start} and ${applications.createdAt} < ${range.endExclusive}`
            : sql`true`
        })::int`,
      })
      .from(applications)
      .where(isNull(applications.deletedAt))
      .then((rows) => rows[0]),
    db
      .select({ status: applications.status, total: sql<number>`count(*)::int` })
      .from(applications)
      .where(isNull(applications.deletedAt))
      .groupBy(applications.status),
    includeFinance
      ? db
          .select({ status: subscriptions.status, total: sql<number>`count(*)::int` })
          .from(subscriptions)
          .groupBy(subscriptions.status)
      : Promise.resolve([]),
    includeFinance
      ? db
          .select({ status: invoices.status, total: sql<number>`count(*)::int` })
          .from(invoices)
          .groupBy(invoices.status)
      : Promise.resolve([]),
    includeFinance
      ? db
          .select({ status: paymentAttempts.status, total: sql<number>`count(*)::int` })
          .from(paymentAttempts)
          .where(
            and(
              range.start ? sql`${paymentAttempts.createdAt} >= ${range.start}` : sql`true`,
              sql`${paymentAttempts.createdAt} < ${range.endExclusive}`,
            ),
          )
          .groupBy(paymentAttempts.status)
      : Promise.resolve([]),
    includeFinance
      ? db
          .select({
            currency: paymentTransactions.currencyCode,
            status: paymentTransactions.status,
            total: sql<string>`coalesce(sum(${paymentTransactions.amountMinor}), 0)::text`,
            count: sql<number>`count(*)::int`,
          })
          .from(paymentTransactions)
          .where(
            and(
              range.start ? sql`${paymentTransactions.verifiedAt} >= ${range.start}` : sql`true`,
              sql`${paymentTransactions.verifiedAt} < ${range.endExclusive}`,
            ),
          )
          .groupBy(paymentTransactions.currencyCode, paymentTransactions.status)
      : Promise.resolve([]),
    includeFinance
      ? db
          .select({
            currency: refunds.currencyCode,
            total: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text`,
            count: sql<number>`count(*)::int`,
          })
          .from(refunds)
          .where(
            and(
              eq(refunds.status, 'succeeded'),
              range.start ? sql`${refunds.createdAt} >= ${range.start}` : sql`true`,
              sql`${refunds.createdAt} < ${range.endExclusive}`,
            ),
          )
          .groupBy(refunds.currencyCode)
      : Promise.resolve([]),
  ]);

  const [auditTotals] = await db
    .select({
      total: sql<number>`count(*)::int`,
      createdInRange: sql<number>`count(*) filter (where ${
        range.start
          ? sql`${auditEvents.createdAt} >= ${range.start} and ${auditEvents.createdAt} < ${range.endExclusive}`
          : sql`true`
      })::int`,
    })
    .from(auditEvents);

  const [ingestionPendingRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(ingestionCandidates)
    .where(eq(ingestionCandidates.status, 'pending_review'));

  const bucket = chooseBucket(range);
  const activityRows = await rawRows<{ bucket_start: string; total: number }>(
    db,
    sql`select to_char(date_trunc(${bucket}, ${auditEvents.createdAt} at time zone ${range.timezone}), 'YYYY-MM-DD') as bucket_start,
               count(*)::int as total
        from audit_events
        where ${range.start ? sql`${auditEvents.createdAt} >= ${range.start}` : sql`true`}
          and ${auditEvents.createdAt} < ${range.endExclusive}
        group by 1
        order by 1`,
  );

  const sourceCount = (status: string) =>
    sourceRows
      .filter((row) => row.status === status)
      .reduce((sum, row) => sum + toCount(row.total), 0);

  const userCount = (status?: string) =>
    userRows
      .filter((row) => !status || row.status === status)
      .reduce((sum, row) => sum + toCount(row.total), 0);

  const roleCounts = ['member', 'reviewer', 'admin', 'owner'].map((role) => ({
    key: role,
    label: role,
    count: userRows
      .filter((row) => row.role === role && row.status === 'active')
      .reduce((sum, row) => sum + toCount(row.total), 0),
  }));

  const moneyByCurrency = new Map<string, CurrencyMoneyRow>();
  if (includeFinance) {
    for (const row of transactionRows) {
      const entry = moneyByCurrency.get(row.currency) ?? {
        currencyCode: row.currency,
        verifiedMinor: 0,
        reversedMinor: 0,
        refundedMinor: 0,
        netMinor: 0,
      };
      const amount = parseMinorSum(row.total);
      if (amount === null) continue;
      if (row.status === 'succeeded') entry.verifiedMinor += amount;
      else entry.reversedMinor += amount;
      moneyByCurrency.set(row.currency, entry);
    }
    for (const row of refundRows) {
      const entry = moneyByCurrency.get(row.currency) ?? {
        currencyCode: row.currency,
        verifiedMinor: 0,
        reversedMinor: 0,
        refundedMinor: 0,
        netMinor: 0,
      };
      const amount = parseMinorSum(row.total);
      if (amount === null) continue;
      entry.refundedMinor += amount;
      moneyByCurrency.set(row.currency, entry);
    }
    for (const entry of moneyByCurrency.values()) {
      entry.netMinor = entry.verifiedMinor - entry.reversedMinor - entry.refundedMinor;
    }
  }

  const reviewStateCount = (state: string) =>
    reviewRows
      .filter((row) => row.state === state)
      .reduce((sum, row) => sum + toCount(row.total), 0);

  return {
    catalogue: {
      published: toCount(catalogueRow?.published),
      sourcesVerified: sourceCount('verified'),
      sourcesUnverified: sourceCount('unverified'),
      sourcesPendingReview: sourceCount('pending_review'),
      sourcesStale: sourceRows.reduce((sum, row) => sum + toCount(row.stale), 0),
      opportunitiesAwaitingReview: toCount(catalogueRow?.awaitingReview),
      expiredButPublished: toCount(catalogueRow?.expiredPublished),
      ingestionCandidatesPending: toCount(ingestionPendingRow?.total),
    },
    people: {
      users: {
        total: userCount(),
        active: userCount('active'),
        suspended: userCount('suspended'),
        byRole: roleCounts,
      },
      organisations: {
        total: organisationRows.reduce((sum, row) => sum + toCount(row.total), 0),
        verified: organisationRows.reduce((sum, row) => sum + toCount(row.verified), 0),
        byType: organisationRows.map((row) => ({
          key: row.type,
          label: row.type.replace(/_/g, ' '),
          count: toCount(row.total),
        })),
      },
      memberships: { active: toCount(membershipRow?.total) },
    },
    workflows: {
      applicationReviews: {
        open: reviewRows
          .filter((row) => row.state !== 'completed')
          .reduce((sum, row) => sum + toCount(row.total), 0),
        completed: reviewStateCount('completed'),
        byState: reviewRows.map((row) => ({
          key: row.state,
          label: row.state.replace(/_/g, ' '),
          count: toCount(row.total),
        })),
      },
      providerVerificationsPending: toCount(providerPendingRow?.total),
      applications: {
        total: toCount(applicationTotals?.total),
        createdInRange: toCount(applicationTotals?.createdInRange),
        byStatus: applicationStatusRows.map((row) => ({
          key: row.status,
          label: row.status.replace(/_/g, ' '),
          count: toCount(row.total),
        })),
      },
    },
    finance: includeFinance
      ? {
          subscriptionsByStatus: subscriptionRows.map((row) => ({
            key: row.status,
            label: row.status.replace(/_/g, ' '),
            count: toCount(row.total),
          })),
          invoicesByStatus: invoiceRows.map((row) => ({
            key: row.status,
            label: row.status,
            count: toCount(row.total),
          })),
          attemptsInRange: attemptRows.map((row) => ({
            key: row.status,
            label: row.status,
            count: toCount(row.total),
          })),
          transactions: {
            count: transactionRows
              .filter((row) => row.status === 'succeeded')
              .reduce((sum, row) => sum + toCount(row.count), 0),
            byCurrency: [...moneyByCurrency.values()].sort((a, b) =>
              a.currencyCode.localeCompare(b.currencyCode),
            ),
          },
          refundsSucceeded: {
            count: refundRows.reduce((sum, row) => sum + toCount(row.count), 0),
            byCurrency: refundRows.map((row) => ({
              currencyCode: row.currency,
              verifiedMinor: 0,
              reversedMinor: 0,
              refundedMinor: parseMinorSum(row.total) ?? 0,
              netMinor: -(parseMinorSum(row.total) ?? 0),
            })),
          },
        }
      : null,
    activity: {
      bucket,
      totalInRange: toCount(auditTotals?.createdInRange),
      points: activityRows.map((row) => ({
        bucketStart: row.bucket_start,
        count: toCount(row.total),
      })),
    },
  };
}
