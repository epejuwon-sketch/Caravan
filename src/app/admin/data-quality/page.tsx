import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ExportLinks } from '@/components/analytics/export-links';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { MetricDefinitions } from '@/components/analytics/metric-definitions';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import { loadDataQuality, type DataQualitySeverity } from '@/modules/analytics/data-quality';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Data quality' };
export const dynamic = 'force-dynamic';

const SEVERITY_BADGE: Record<DataQualitySeverity, BadgeVariant> = {
  high: 'danger',
  medium: 'warning',
  low: 'muted',
};

export default async function DataQualityPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Data quality" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/data-quality');

  if (!canPlatform(viewer.context.user.platformRole, 'platform.analytics.read')) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Data quality</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Data quality review is limited to platform staff.
        </p>
      </div>
    );
  }

  const params = await searchParams;
  const { range } = rangeFromSearchParams(params);
  const report = await loadDataQuality(getDb());
  const high = report.issues.filter((issue) => issue.severity === 'high');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform</p>
        <h1 className="font-display text-3xl text-cream">Data quality</h1>
        <p className="max-w-2xl text-sm text-muted">
          Read-only findings over published records and the ingestion queue. Nothing is repaired
          automatically: a missing deadline or a stale verification needs a person to check the
          source and decide.
        </p>
        <p className="text-xs text-muted">
          Checked {report.checkedAt.toISOString().replace('T', ' ').slice(0, 16)} UTC
        </p>
      </header>

      <MetricGrid>
        <MetricCard
          label="Published records checked"
          value={formatCount(report.publishedRecords)}
        />
        <MetricCard
          label="Findings"
          value={formatCount(report.totalFindings)}
          tone={report.totalFindings > 0 ? 'attention' : 'default'}
          detail="One record can hold more than one finding"
        />
        <MetricCard
          label="High severity categories"
          value={formatCount(high.length)}
          tone={high.length > 0 ? 'attention' : 'default'}
        />
      </MetricGrid>

      {report.issues.length === 0 ? (
        <EmptyState
          title="No findings"
          description="Every published record passed each rule on this page. The checks run again on every visit."
          action={
            <Link href="/admin/analytics" className="text-sm text-gold-300 hover:text-gold-200">
              Back to platform analytics
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          {report.issues.map((issue) => (
            <section
              key={issue.key}
              aria-label={issue.title}
              className="rounded-sm border border-line bg-ink-900/60 p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg text-cream">{issue.title}</h2>
                    <Badge variant={SEVERITY_BADGE[issue.severity]}>{issue.severity}</Badge>
                  </div>
                  <p className="mt-1 max-w-2xl text-sm text-muted">{issue.description}</p>
                </div>
                <p className="font-display text-2xl text-cream">{formatCount(issue.count)}</p>
              </div>

              {issue.samples.length > 0 ? (
                <ul className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
                  {issue.samples.map((sample) => (
                    <li
                      key={sample.id}
                      className="flex flex-wrap items-baseline justify-between gap-2"
                    >
                      <Link
                        href={
                          issue.key === 'duplicate_leads_pending'
                            ? '/admin/ingestion'
                            : `/admin/opportunities/${sample.id}`
                        }
                        className="text-cream hover:text-gold-200"
                      >
                        {sample.title}
                      </Link>
                      <span className="text-xs text-muted">{sample.slug || 'no slug'}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              <p className="mt-3 text-xs">
                <Link href={issue.href} className="text-gold-300 hover:text-gold-200">
                  Where to fix this →
                </Link>
              </p>
            </section>
          ))}
        </div>
      )}

      <MetricDefinitions surface="dataQuality" />
      <ExportLinks
        reports={[{ report: 'data-quality', rows: 'one row per example' }]}
        range={range}
      />
    </div>
  );
}
