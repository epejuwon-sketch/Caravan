import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { BreakdownTable } from '@/components/analytics/breakdown-table';
import { ExportLinks } from '@/components/analytics/export-links';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { MetricDefinitions } from '@/components/analytics/metric-definitions';
import { RangeFilter } from '@/components/analytics/range-filter';
import { EmptyState } from '@/components/empty-state';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { loadApplicantAnalytics } from '@/modules/analytics/applicant';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Application analytics' };
export const dynamic = 'force-dynamic';

export default async function ApplicantAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Application analytics" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/analytics/applications');

  const params = await searchParams;
  const { range, error } = rangeFromSearchParams(params);
  const analytics = await loadApplicantAnalytics(getDb(), {
    actor: viewer.context.actor,
    range,
  });

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Your workspace</p>
        <h1 className="font-display text-3xl text-cream">Application analytics</h1>
        <p className="max-w-2xl text-sm text-muted">
          Your own applications only. Preparation progress measures completed tasks; it is not a
          probability of funding, and CARAVAN does not estimate one.
        </p>
        <p className="text-xs text-muted">Showing {range.label}</p>
      </header>

      <RangeFilter action="/analytics/applications" range={range} />
      {error ? (
        <p className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          {error}
        </p>
      ) : null}

      {analytics.applications.total === 0 ? (
        <EmptyState
          title="No applications yet"
          description="Once you start an application, this page shows your pipeline, deadlines and checklist progress. Nothing is pre-filled."
          action={<ButtonLink href="/opportunities">Find an opportunity</ButtonLink>}
        />
      ) : (
        <>
          <MetricGrid>
            <MetricCard
              label="In progress"
              value={formatCount(analytics.applications.active)}
              detail={`${formatCount(analytics.applications.createdInRange)} started in this window`}
            />
            <MetricCard
              label="Submitted"
              value={formatCount(analytics.applications.submitted)}
              detail="Includes submitted, under review, shortlisted and decided"
            />
            <MetricCard
              label="Outcomes recorded"
              value={formatCount(analytics.applications.outcomesRecorded)}
              detail="Awarded, rejected or withdrawn"
            />
            <MetricCard
              label="Deadlines in 30 days"
              value={formatCount(analytics.deadlines.next30Days)}
              detail={`${formatCount(analytics.deadlines.next14Days)} within 14 days`}
            />
            <MetricCard
              label="Overdue"
              value={formatCount(analytics.deadlines.overdue)}
              tone={analytics.deadlines.overdue > 0 ? 'attention' : 'default'}
              detail="Open applications past their internal or provider deadline"
            />
            <MetricCard
              label="Checklist progress"
              value={analytics.checklist.percent === null ? '—' : `${analytics.checklist.percent}%`}
              detail={`${formatCount(analytics.checklist.done)} of ${formatCount(analytics.checklist.items)} tasks done · ${formatCount(analytics.checklist.applicationsWithOutstanding)} with outstanding mandatory tasks`}
            />
            <MetricCard
              label="Saved opportunities"
              value={formatCount(analytics.saved.total)}
              detail={`${formatCount(analytics.saved.addedInRange)} saved in this window`}
            />
            <MetricCard
              label="Eligibility evaluations"
              value={formatCount(analytics.eligibility.evaluations)}
              detail="Recorded against your personal profile"
            />
            <MetricCard
              label="Documents stored"
              value={formatCount(analytics.documents.total)}
              detail="Counts only; document contents are never analysed here"
            />
          </MetricGrid>

          <div className="grid gap-4 lg:grid-cols-2">
            <BreakdownTable
              title="Applications by status"
              rows={analytics.applications.byStatus}
              total={analytics.applications.total}
              emptyMessage="No applications recorded."
            />
            <BreakdownTable
              title="Eligibility outcomes"
              rows={analytics.eligibility.byOutcome}
              emptyMessage="No eligibility evaluation has been recorded for your profile."
              footer="An evaluation reflects the answers on your profile, not a funding decision."
            />
            <BreakdownTable
              title="Documents by category"
              rows={analytics.documents.byCategory}
              emptyMessage="No documents uploaded."
            />
          </div>

          <FormSection
            title="Upcoming deadlines"
            description="Open applications, earliest first. The due date is your internal deadline where set, otherwise the provider's closing date."
          >
            {analytics.deadlines.upcoming.length === 0 ? (
              <p className="text-sm text-muted">No upcoming deadline on an open application.</p>
            ) : (
              <ul className="divide-y divide-line">
                {analytics.deadlines.upcoming.map((item) => (
                  <li
                    key={item.applicationId}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-3"
                  >
                    <Link
                      href={`/workspace/${item.applicationId}`}
                      className="text-cream hover:text-gold-200"
                    >
                      {item.title}
                    </Link>
                    <span className="text-xs text-muted">
                      {item.status.replace(/_/g, ' ')} · due {formatTimestamp(item.dueAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>

          <MetricDefinitions surface="applicant" />
          <ExportLinks
            reports={[{ report: 'applications', rows: 'one row per application' }]}
            range={range}
          />
        </>
      )}
    </div>
  );
}
