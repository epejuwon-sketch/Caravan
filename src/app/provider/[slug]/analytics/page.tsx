import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { BreakdownTable } from '@/components/analytics/breakdown-table';
import { ExportLinks } from '@/components/analytics/export-links';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { MetricDefinitions } from '@/components/analytics/metric-definitions';
import { RangeFilter } from '@/components/analytics/range-filter';
import { ProviderNav, VerificationBadge } from '@/components/provider/provider-nav';
import { FormSection } from '@/components/ui/field';
import { loadProviderAnalytics } from '@/modules/analytics/provider';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { loadProviderPage } from '@/modules/provider/page-access';

export const metadata: Metadata = { title: 'Provider reporting' };
export const dynamic = 'force-dynamic';

export default async function ProviderAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const access = await loadProviderPage(slug);
  if (access.kind === 'unconfigured') return <ConfigurationNotice feature="Provider reporting" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/analytics`);
  if (access.kind === 'not_found') notFound();

  const query = await searchParams;
  const { range, error } = rangeFromSearchParams(query);
  const analytics = await loadProviderAnalytics(access.db, {
    actor: access.actor,
    organisationSlug: slug,
    range,
  });
  if (!analytics) notFound();

  const { provider, programmes, applications, activity } = analytics;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{provider.organisationName}</h1>
          <VerificationBadge status={access.context.account.status} />
        </div>
        <p className="max-w-2xl text-sm text-muted">
          Counts for programmes this account owns. Applicant identities and documents are not part
          of this report, and an award recorded here is not a disbursement.
        </p>
        <p className="text-xs text-muted">Showing {range.label}</p>
      </header>

      <ProviderNav slug={slug} role={access.context.role} current={`/provider/${slug}/analytics`} />

      <RangeFilter action={`/provider/${slug}/analytics`} range={range} />
      {error ? (
        <p className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          {error}
        </p>
      ) : null}

      <MetricGrid>
        <MetricCard
          label="Programmes"
          value={formatCount(programmes.total)}
          detail={`${formatCount(programmes.published)} published`}
        />
        <MetricCard
          label="Applications received"
          value={formatCount(applications.total)}
          detail={`${formatCount(applications.receivedInRange)} in this window`}
        />
        <MetricCard
          label="Awaiting a decision"
          value={formatCount(applications.awaitingDecision)}
          tone={applications.awaitingDecision > 0 ? 'attention' : 'default'}
          detail="No final decision recorded yet"
        />
        <MetricCard
          label="Decisions recorded in range"
          value={formatCount(applications.decidedInRange)}
          detail="Every recorded decision, including information requests"
        />
        <MetricCard
          label="Under internal review"
          value={formatCount(applications.underInternalReview)}
          detail="Applicant-side review state on these applications"
        />
      </MetricGrid>

      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownTable
          title="Programmes by publication status"
          rows={programmes.byPublicationStatus}
          total={programmes.total}
          emptyMessage="This account owns no programmes."
          footer="A programme is public only after platform verification and publication."
        />
        <BreakdownTable
          title="Programmes by category"
          rows={programmes.byCategory}
          total={programmes.total}
          emptyMessage="No programme category recorded."
        />
        <BreakdownTable
          title="Latest decision per application"
          description="The most recent decision recorded for each application."
          rows={applications.byDecision}
          emptyMessage="No provider decision has been recorded."
        />
        <BreakdownTable
          title="Applications by applicant status"
          rows={applications.byApplicantStatus}
          total={applications.total}
          emptyMessage="No application has been received."
        />
      </div>

      <FormSection
        title="Applications received over time"
        description={`Grouped by ${activity.bucket} in ${range.timezone}. Only applications inside the selected window are counted.`}
      >
        {activity.points.length === 0 ? (
          <p className="text-sm text-muted">No application was received in this window.</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Applications received per {activity.bucket}</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="py-2 font-medium">
                  {activity.bucket === 'day'
                    ? 'Day'
                    : activity.bucket === 'week'
                      ? 'Week of'
                      : 'Month of'}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Applications
                </th>
              </tr>
            </thead>
            <tbody>
              {activity.points.map((point) => (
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
      </FormSection>

      <p className="text-xs text-muted">
        <Link href={`/provider/${slug}/applications`} className="text-gold-300 hover:text-gold-200">
          Open the application queue
        </Link>{' '}
        to review individual applications.
      </p>

      <MetricDefinitions surface="provider" />
      <ExportLinks
        reports={[{ report: 'provider-programmes', rows: 'one row per programme' }]}
        range={range}
        scope={{ organisation: slug }}
      />
    </div>
  );
}
