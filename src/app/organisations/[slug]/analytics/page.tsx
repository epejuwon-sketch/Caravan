import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { BreakdownTable } from '@/components/analytics/breakdown-table';
import { ExportLinks } from '@/components/analytics/export-links';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { MetricDefinitions } from '@/components/analytics/metric-definitions';
import { RangeFilter } from '@/components/analytics/range-filter';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { loadOrganisationAnalytics } from '@/modules/analytics/organisation';
import { limitLabel } from '@/modules/billing/labels';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation analytics' };
export const dynamic = 'force-dynamic';

export default async function OrganisationAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation analytics" />;
  }
  if (viewer.status === 'anonymous') redirect(`/sign-in?next=/organisations/${slug}/analytics`);

  const query = await searchParams;
  const { range, error } = rangeFromSearchParams(query);
  const analytics = await loadOrganisationAnalytics(getDb(), {
    actor: viewer.context.actor,
    organisationSlug: slug,
    range,
  });
  if (!analytics) notFound();

  const { organisation, applications, reviews, programmes, members, saved, entitlements } =
    analytics;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <Link href={`/organisations/${slug}`} className="text-xs text-gold-300 hover:text-gold-200">
          ← {organisation.name}
        </Link>
        <h1 className="font-display text-3xl text-cream">Organisation analytics</h1>
        <p className="max-w-2xl text-sm text-muted">
          Counted from this organisation’s own records. A section you do not hold a permission for
          is omitted rather than shown as zero.
        </p>
        <p className="text-xs text-muted">Showing {range.label}</p>
      </header>

      <RangeFilter action={`/organisations/${slug}/analytics`} range={range} />
      {error ? (
        <p className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          {error}
        </p>
      ) : null}

      {applications ? (
        <>
          <MetricGrid>
            <MetricCard
              label="Applications"
              value={formatCount(applications.total)}
              detail={`${formatCount(applications.createdInRange)} started in this window`}
            />
            <MetricCard
              label="Active"
              value={formatCount(applications.active)}
              detail="Draft through shortlisted"
            />
            <MetricCard
              label="Submitted"
              value={formatCount(applications.submitted)}
              detail="Submitted or further along"
            />
            <MetricCard
              label="Outcomes recorded"
              value={formatCount(applications.outcomesRecorded)}
              detail="Awarded, rejected or withdrawn"
            />
          </MetricGrid>

          <BreakdownTable
            title="Applications by status"
            rows={applications.byStatus}
            total={applications.total}
            emptyMessage="This organisation has no applications."
          />
        </>
      ) : (
        <p className="rounded-sm border border-line bg-ink-900/60 p-5 text-sm text-muted">
          Application figures are available to members with application read access.
        </p>
      )}

      {reviews ? (
        <FormSection
          title="Review workload"
          description="Internal reviews across this organisation’s applications."
        >
          <MetricGrid>
            <MetricCard label="Open reviews" value={formatCount(reviews.open)} />
            <MetricCard label="Completed reviews" value={formatCount(reviews.completed)} />
            <MetricCard
              label="Assignments awaiting submission"
              value={formatCount(reviews.pendingReviewerAssignments)}
              tone={reviews.pendingReviewerAssignments > 0 ? 'attention' : 'default'}
            />
          </MetricGrid>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <BreakdownTable
              title="Reviews by state"
              rows={reviews.byState}
              total={reviews.total}
              emptyMessage="No review has been opened."
            />
            <div className="rounded-sm border border-line p-4">
              <h3 className="text-sm font-semibold text-cream">Reviewers</h3>
              {reviews.reviewers.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No reviewer is assigned.</p>
              ) : (
                <table className="mt-3 w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th scope="col" className="py-2 font-medium">
                        Reviewer
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Assigned
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Submitted
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviews.reviewers.map((reviewer) => (
                      <tr key={reviewer.userId} className="border-b border-line/60 last:border-0">
                        <th scope="row" className="py-2 text-left font-normal text-cream">
                          {reviewer.displayName}
                        </th>
                        <td className="py-2 text-right text-muted-strong tabular-nums">
                          {formatCount(reviewer.assigned)}
                        </td>
                        <td className="py-2 text-right text-muted tabular-nums">
                          {formatCount(reviewer.submitted)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </FormSection>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {programmes ? (
          <BreakdownTable
            title="Programmes owned by this organisation"
            description="Publication state of programmes this organisation manages."
            rows={programmes.byPublicationStatus}
            total={programmes.total}
            emptyMessage="No programme is owned by this organisation."
            footer={`${formatCount(programmes.published)} currently published.`}
          />
        ) : null}

        <div className="rounded-sm border border-line bg-ink-900/60 p-6">
          <h2 className="font-display text-xl text-cream">Membership</h2>
          <p className="mt-1 text-sm text-muted">
            {formatCount(members?.total ?? 0)} memberships, {formatCount(members?.active ?? 0)}{' '}
            active
            {members && members.invited > 0 ? `, ${formatCount(members.invited)} invited` : ''}.
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            {(members?.byRole ?? []).map((role) => (
              <div key={role.key}>
                <dt className="text-xs text-muted">{role.label}</dt>
                <dd className="text-cream">{formatCount(role.count)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-muted">
            Saved opportunities: {formatCount(saved?.total ?? 0)}
          </p>
        </div>
      </div>

      {entitlements ? (
        <FormSection
          title="Plan and entitlements"
          description="Derived from the organisation’s subscription records, not from a browser state."
        >
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={entitlements.fromSubscription ? 'gold' : 'muted'}>
              {entitlements.planName}
            </Badge>
            <span className="text-sm text-muted">
              {entitlements.fromSubscription
                ? 'From an active subscription'
                : 'Free plan (no paid subscription)'}
            </span>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(entitlements.limits).map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted">{limitLabel(key)}</dt>
                <dd className="text-cream">
                  {value === null ? 'Not limited' : formatCount(value)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-muted">
            {entitlements.entitlements.length} capabilities enabled on this plan.
          </p>
        </FormSection>
      ) : null}

      <MetricDefinitions surface="organisation" />
      <ExportLinks
        reports={[{ report: 'organisation-applications', rows: 'one row per application' }]}
        range={range}
        scope={{ organisation: slug }}
      />
    </div>
  );
}
