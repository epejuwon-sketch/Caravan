import type { Metadata } from 'next';
import Link from 'next/link';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { loadApplicantAnalytics } from '@/modules/analytics/applicant';
import { loadCatalogueAnalytics } from '@/modules/analytics/catalogue';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listOrganisationsForActor } from '@/modules/organisations/service';
import { listProviderAccountsForActor } from '@/modules/provider/access';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Insights' };
export const dynamic = 'force-dynamic';

export default async function AnalyticsHubPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Insights" />;

  const params = await searchParams;
  const { range } = rangeFromSearchParams(params);
  const db = getDb();
  const catalogue = await loadCatalogueAnalytics(db, { range });

  const applicant =
    viewer.status === 'authenticated'
      ? await loadApplicantAnalytics(db, { actor: viewer.context.actor, range })
      : null;

  const organisations =
    viewer.status === 'authenticated'
      ? await listOrganisationsForActor(db, viewer.context.actor)
      : [];
  const providerAccounts =
    viewer.status === 'authenticated'
      ? await listProviderAccountsForActor(db, viewer.context.actor)
      : [];

  const staff =
    viewer.status === 'authenticated' &&
    canPlatform(viewer.context.user.platformRole, 'platform.analytics.read');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Insights</p>
        <h1 className="font-display text-3xl text-cream">What the records show</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every figure on CARAVAN is counted from stored records. Nothing here is a projection, a
          target or an estimate, and an empty result is shown as empty rather than filled in.
        </p>
      </header>

      <section aria-label="Public catalogue" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl text-cream">Public catalogue</h2>
          <Link
            href="/analytics/opportunities"
            className="text-sm text-gold-300 hover:text-gold-200"
          >
            Full opportunity intelligence →
          </Link>
        </div>
        <MetricGrid>
          <MetricCard
            label="Published opportunities"
            value={formatCount(catalogue.totals.published)}
            detail="Public, verified, not withdrawn"
          />
          <MetricCard
            label="Closing in 30 days"
            value={formatCount(catalogue.totals.closingSoon)}
            detail="Deadlines you can still act on"
          />
          <MetricCard
            label="With a stated amount"
            value={formatCount(catalogue.totals.withStatedAmount)}
            detail="Fixed or ranged, never summed"
          />
        </MetricGrid>
      </section>

      {viewer.status === 'authenticated' && applicant ? (
        <section aria-label="Your preparation" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl text-cream">Your preparation</h2>
            <Link
              href="/analytics/applications"
              className="text-sm text-gold-300 hover:text-gold-200"
            >
              Your application analytics →
            </Link>
          </div>
          <MetricGrid>
            <MetricCard
              label="Applications in progress"
              value={formatCount(applicant.applications.active)}
              detail={`${formatCount(applicant.applications.total)} recorded in total`}
            />
            <MetricCard
              label="Deadlines in 30 days"
              value={formatCount(applicant.deadlines.next30Days)}
              detail={
                applicant.deadlines.overdue > 0
                  ? `${formatCount(applicant.deadlines.overdue)} already overdue`
                  : 'None overdue'
              }
              tone={applicant.deadlines.overdue > 0 ? 'attention' : 'default'}
            />
            <MetricCard
              label="Checklist progress"
              value={applicant.checklist.percent === null ? '—' : `${applicant.checklist.percent}%`}
              detail={`${formatCount(applicant.checklist.done)} of ${formatCount(applicant.checklist.items)} tasks done`}
            />
          </MetricGrid>
        </section>
      ) : viewer.status === 'anonymous' ? (
        <section className="rounded-sm border border-line bg-ink-900/60 p-6">
          <h2 className="font-display text-xl text-cream">Your preparation</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Sign in to see your own applications, deadlines and checklist progress. Personal
            analytics are never public.
          </p>
          <div className="mt-4">
            <ButtonLink href="/sign-in?next=/analytics" variant="secondary">
              Sign in
            </ButtonLink>
          </div>
        </section>
      ) : (
        <section className="rounded-sm border border-line bg-ink-900/60 p-6">
          <p className="text-sm text-muted">
            <Link href="/sign-in?next=/analytics" className="text-gold-300 hover:text-gold-200">
              Sign in
            </Link>{' '}
            to see your own preparation analytics.
          </p>
        </section>
      )}

      {organisations.length > 0 || providerAccounts.length > 0 || staff ? (
        <FormSection
          title="Reporting you have access to"
          description="Each report is limited to records the viewer holds a permission for."
        >
          <ul className="space-y-3">
            {organisations.map((organisation) => (
              <li key={organisation.id}>
                <Link
                  href={`/organisations/${organisation.slug}/analytics`}
                  className="text-cream hover:text-gold-200"
                >
                  {organisation.name} — organisation analytics
                </Link>
              </li>
            ))}
            {providerAccounts.map((account) => (
              <li key={account.organisationId}>
                <Link
                  href={`/provider/${account.organisationSlug}/analytics`}
                  className="text-cream hover:text-gold-200"
                >
                  {account.organisationName} — provider reporting
                </Link>
              </li>
            ))}
            {staff ? (
              <>
                <li>
                  <Link href="/admin/analytics" className="text-cream hover:text-gold-200">
                    Platform operations analytics
                  </Link>
                </li>
                <li>
                  <Link href="/admin/data-quality" className="text-cream hover:text-gold-200">
                    Data quality findings
                  </Link>
                </li>
              </>
            ) : null}
          </ul>
        </FormSection>
      ) : null}
    </div>
  );
}
