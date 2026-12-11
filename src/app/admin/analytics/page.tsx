import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { BreakdownTable } from '@/components/analytics/breakdown-table';
import { ExportLinks } from '@/components/analytics/export-links';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { MetricDefinitions } from '@/components/analytics/metric-definitions';
import { RangeFilter } from '@/components/analytics/range-filter';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { loadPlatformAnalytics } from '@/modules/analytics/platform';
import { suppressSmallCohorts } from '@/modules/analytics/privacy';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Platform analytics' };
export const dynamic = 'force-dynamic';

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Platform analytics" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/analytics');

  if (!canPlatform(viewer.context.user.platformRole, 'platform.analytics.read')) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Platform analytics</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Operational reporting is limited to platform staff.
        </p>
      </div>
    );
  }

  const params = await searchParams;
  const { range, error } = rangeFromSearchParams(params);
  const analytics = await loadPlatformAnalytics(getDb(), {
    actor: viewer.context.actor,
    range,
  });

  const organisationTypes = suppressSmallCohorts(analytics.people.organisations.byType);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform</p>
        <h1 className="font-display text-3xl text-cream">Platform analytics</h1>
        <p className="max-w-2xl text-sm text-muted">
          Operational counts from the live database. Money appears only where a verified transaction
          proves it moved; attempts are shown separately and never added to revenue.
        </p>
        <p className="text-xs text-muted">Showing {range.label}</p>
      </header>

      <RangeFilter action="/admin/analytics" range={range} />
      {error ? (
        <p className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          {error}
        </p>
      ) : null}

      <section aria-label="Catalogue health" className="space-y-3">
        <h2 className="font-display text-xl text-cream">Catalogue and sources</h2>
        <MetricGrid>
          <MetricCard
            label="Published opportunities"
            value={formatCount(analytics.catalogue.published)}
          />
          <MetricCard
            label="Awaiting review"
            value={formatCount(analytics.catalogue.opportunitiesAwaitingReview)}
            detail="Publication status in review"
          />
          <MetricCard
            label="Expired but published"
            value={formatCount(analytics.catalogue.expiredButPublished)}
            tone={analytics.catalogue.expiredButPublished > 0 ? 'attention' : 'default'}
            detail="See data quality findings"
          />
          <MetricCard
            label="Sources verified"
            value={formatCount(analytics.catalogue.sourcesVerified)}
            detail={`${formatCount(analytics.catalogue.sourcesPendingReview)} pending review`}
          />
          <MetricCard
            label="Sources not fetched in 30 days"
            value={formatCount(analytics.catalogue.sourcesStale)}
            tone={analytics.catalogue.sourcesStale > 0 ? 'attention' : 'default'}
            detail="Active sources with no recent successful retrieval"
          />
          <MetricCard
            label="Ingestion leads pending"
            value={formatCount(analytics.catalogue.ingestionCandidatesPending)}
          />
        </MetricGrid>
      </section>

      <section aria-label="People" className="space-y-3">
        <h2 className="font-display text-xl text-cream">People and organisations</h2>
        <MetricGrid>
          <MetricCard
            label="Users"
            value={formatCount(analytics.people.users.total)}
            detail={`${formatCount(analytics.people.users.active)} active · ${formatCount(analytics.people.users.suspended)} suspended`}
          />
          <MetricCard
            label="Organisations"
            value={formatCount(analytics.people.organisations.total)}
            detail={`${formatCount(analytics.people.organisations.verified)} verified`}
          />
          <MetricCard
            label="Active memberships"
            value={formatCount(analytics.people.memberships.active)}
          />
        </MetricGrid>
        <div className="grid gap-4 lg:grid-cols-2">
          <BreakdownTable
            title="Users by platform role"
            description="Active users only."
            rows={analytics.people.users.byRole}
            emptyMessage="No active user holds a platform role."
          />
          <BreakdownTable
            title="Organisations by type"
            description="Cohorts smaller than five are suppressed."
            rows={organisationTypes.rows}
            emptyMessage="No organisation is recorded."
            footer={
              organisationTypes.suppressedCategories > 0
                ? `${organisationTypes.suppressedCategories} smaller cohort(s) hidden, holding ${organisationTypes.suppressedCount} organisation(s).`
                : undefined
            }
          />
        </div>
      </section>

      <section aria-label="Workflow" className="space-y-3">
        <h2 className="font-display text-xl text-cream">Workflow</h2>
        <MetricGrid>
          <MetricCard
            label="Open application reviews"
            value={formatCount(analytics.workflows.applicationReviews.open)}
          />
          <MetricCard
            label="Completed reviews"
            value={formatCount(analytics.workflows.applicationReviews.completed)}
          />
          <MetricCard
            label="Provider verifications pending"
            value={formatCount(analytics.workflows.providerVerificationsPending)}
            tone={analytics.workflows.providerVerificationsPending > 0 ? 'attention' : 'default'}
          />
          <MetricCard
            label="Applications"
            value={formatCount(analytics.workflows.applications.total)}
            detail={`${formatCount(analytics.workflows.applications.createdInRange)} created in this window`}
          />
        </MetricGrid>
        <div className="grid gap-4 lg:grid-cols-2">
          <BreakdownTable
            title="Application reviews by state"
            rows={analytics.workflows.applicationReviews.byState}
            emptyMessage="No review has been opened."
          />
          <BreakdownTable
            title="Applications by status"
            rows={analytics.workflows.applications.byStatus}
            total={analytics.workflows.applications.total}
            emptyMessage="No application has been created."
          />
        </div>
      </section>

      {analytics.finance ? (
        <section aria-label="Finance" className="space-y-3">
          <h2 className="font-display text-xl text-cream">Billing</h2>
          <p className="max-w-2xl text-xs text-muted">
            Verified payments only. Recurring revenue is not computed, because the system stores a
            contracted price rather than a revenue schedule.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <BreakdownTable
              title="Subscriptions by status"
              rows={analytics.finance.subscriptionsByStatus}
              emptyMessage="No subscription exists."
            />
            <BreakdownTable
              title="Invoices by status"
              rows={analytics.finance.invoicesByStatus}
              emptyMessage="No invoice exists."
            />
            <BreakdownTable
              title="Payment attempts in range"
              description="An attempt is what we asked the provider to do. It is not revenue."
              rows={analytics.finance.attemptsInRange}
              emptyMessage="No payment attempt in this window."
            />
            <div className="rounded-sm border border-line bg-ink-900/60 p-6">
              <h3 className="font-display text-lg text-cream">Verified payments by currency</h3>
              {analytics.finance.transactions.byCurrency.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No verified transaction in this window.</p>
              ) : (
                <table className="mt-3 w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th scope="col" className="py-2 font-medium">
                        Currency
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Verified
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Reversed
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Refunded
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Net
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.finance.transactions.byCurrency.map((row) => (
                      <tr key={row.currencyCode} className="border-b border-line/60 last:border-0">
                        <th scope="row" className="py-2 text-left font-normal text-cream">
                          {row.currencyCode}
                        </th>
                        <td className="py-2 text-right text-muted-strong tabular-nums">
                          {formatMinorUnits(row.verifiedMinor, row.currencyCode)}
                        </td>
                        <td className="py-2 text-right text-muted tabular-nums">
                          {formatMinorUnits(row.reversedMinor, row.currencyCode)}
                        </td>
                        <td className="py-2 text-right text-muted tabular-nums">
                          {formatMinorUnits(row.refundedMinor, row.currencyCode)}
                        </td>
                        <td className="py-2 text-right text-cream tabular-nums">
                          {formatMinorUnits(row.netMinor, row.currencyCode)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="mt-3 text-xs text-muted">
                {formatCount(analytics.finance.transactions.count)} successful transaction(s) ·{' '}
                {formatCount(analytics.finance.refundsSucceeded.count)} succeeded refund(s). Amounts
                in different currencies are never combined.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <p className="rounded-sm border border-line bg-ink-900/60 p-5 text-sm text-muted">
          Billing figures are limited to platform owners.
        </p>
      )}

      <FormSection
        title="Recorded platform activity"
        description={`Audit events per ${analytics.activity.bucket} in ${range.timezone}. A count of recorded actions, not a measure of impact.`}
      >
        {analytics.activity.points.length === 0 ? (
          <p className="text-sm text-muted">No audit event was recorded in this window.</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Audit events per {analytics.activity.bucket}</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="py-2 font-medium">
                  Period
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Events
                </th>
              </tr>
            </thead>
            <tbody>
              {analytics.activity.points.map((point) => (
                <tr key={point.bucketStart} className="border-b border-line/60 last:border-0">
                  <th scope="row" className="py-2 text-left font-normal text-cream">
                    {point.bucketStart}
                  </th>
                  <td className="py-2 text-right text-muted-strong tabular-nums">
                    {formatCount(point.count)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-muted">
          {formatCount(analytics.activity.totalInRange)} events in this window.
        </p>
      </FormSection>

      <p className="text-sm text-muted">
        <Link href="/admin/data-quality" className="text-gold-300 hover:text-gold-200">
          Review data quality findings →
        </Link>
      </p>

      <MetricDefinitions surface="platform" />
      <MetricDefinitions surface="finance" />
      <ExportLinks
        reports={[
          { report: 'platform-operations', rows: 'one row per metric' },
          { report: 'data-quality', rows: 'one row per example' },
        ]}
        range={range}
      />
    </div>
  );
}
