import type { Metadata } from 'next';
import Link from 'next/link';
import { BreakdownTable } from '@/components/analytics/breakdown-table';
import { ExportLinks } from '@/components/analytics/export-links';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { MetricDefinitions } from '@/components/analytics/metric-definitions';
import { RangeFilter } from '@/components/analytics/range-filter';
import { EmptyState } from '@/components/empty-state';
import { FormSection } from '@/components/ui/field';
import { formatAmountRange, formatDate } from '@/lib/money';
import { loadCatalogueAnalytics } from '@/modules/analytics/catalogue';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Opportunity intelligence' };
export const dynamic = 'force-dynamic';

export default async function OpportunityAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const { range, error } = rangeFromSearchParams(params);
  const analytics = await loadCatalogueAnalytics(getDb(), { range });
  const { totals } = analytics;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Public intelligence</p>
        <h1 className="font-display text-3xl text-cream">Opportunity catalogue</h1>
        <p className="max-w-2xl text-sm text-muted">
          Counts over records that are public right now: published, verified and not withdrawn.
          Amounts are never added across programmes or currencies, because an award amount describes
          one award.
        </p>
        <p className="text-xs text-muted">Showing {range.label}</p>
      </header>

      <RangeFilter action="/analytics/opportunities" range={range} />
      {error ? (
        <p className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          {error}
        </p>
      ) : null}

      {totals.published === 0 ? (
        <EmptyState
          title="No public opportunities in this window"
          description="Nothing is published for this period. A draft or unverified record never appears in these figures, so the count is zero rather than a partial catalogue."
          action={
            <Link href="/opportunities" className="text-sm text-gold-300 hover:text-gold-200">
              Browse the catalogue
            </Link>
          }
        />
      ) : (
        <>
          <MetricGrid>
            <MetricCard
              label="Published opportunities"
              value={formatCount(totals.published)}
              detail={`${formatCount(totals.publishedInRange)} published inside this window`}
            />
            <MetricCard
              label="Closing in 30 days"
              value={formatCount(totals.closingSoon)}
              detail="Deadlines between now and 30 days from now"
            />
            <MetricCard
              label="With a stated amount"
              value={formatCount(totals.withStatedAmount)}
              detail={`${formatCount(totals.fixedAwards)} fixed · ${formatCount(totals.rangeAwards)} range · ${formatCount(totals.estimatedAmounts)} indicative`}
            />
            <MetricCard
              label="Multi-country or regional"
              value={formatCount(totals.multiCountry)}
              detail="Geographic scope wider than one country"
            />
            <MetricCard
              label="Past deadline, still listed"
              value={formatCount(totals.expiredButPublished)}
              tone={totals.expiredButPublished > 0 ? 'attention' : 'default'}
              detail="Catalogue hygiene signal; these are not open calls"
            />
            <MetricCard
              label="No closing date"
              value={formatCount(totals.missingDeadline)}
              tone={totals.missingDeadline > 0 ? 'attention' : 'default'}
              detail="Rolling or unstated deadlines"
            />
          </MetricGrid>

          <div className="grid gap-4 lg:grid-cols-2">
            <BreakdownTable
              title="By funding type"
              rows={analytics.byFundingType}
              total={totals.published}
              emptyMessage="No funding types in this window."
            />
            <BreakdownTable
              title="By category"
              rows={analytics.byCategory}
              total={totals.published}
              emptyMessage="No categories recorded for these records."
            />
            <BreakdownTable
              title="By country"
              rows={analytics.byCountry}
              total={totals.published}
              emptyMessage="No country recorded for these records."
            />
            <BreakdownTable
              title="By currency"
              rows={analytics.byCurrency}
              total={totals.published}
              emptyMessage="No currency recorded for these records."
            />
            <BreakdownTable
              title="By eligible applicant type"
              rows={analytics.byApplicantType}
              total={totals.published}
              emptyMessage="No applicant types recorded."
            />
            <BreakdownTable
              title="Verification age"
              rows={analytics.freshness}
              total={totals.published}
              emptyMessage="No verification dates recorded."
              footer="A record that has not been re-checked recently may describe terms that have changed."
            />
          </div>

          <FormSection
            title="Recently published"
            description="The newest records inside this window."
          >
            {analytics.recentlyPublished.length === 0 ? (
              <p className="text-sm text-muted">Nothing was published in this window.</p>
            ) : (
              <ul className="divide-y divide-line">
                {analytics.recentlyPublished.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-3"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/opportunities/${row.slug}`}
                        className="text-cream hover:text-gold-200"
                      >
                        {row.title}
                      </Link>
                      <p className="text-xs text-muted">
                        {row.providerName ?? 'Provider not recorded'} ·{' '}
                        {row.countryName ?? 'Country not stated'}
                      </p>
                    </div>
                    <div className="text-right text-xs text-muted">
                      <p>
                        {formatAmountRange({
                          amountMin: row.amountMin,
                          amountMax: row.amountMax,
                          amountFixed: row.amountFixed,
                          currencyCode: row.currencyCode,
                          isEstimate: row.amountIsEstimate,
                        }) ?? 'Amount not stated'}
                      </p>
                      <p>Published {formatDate(row.publishedAt) ?? 'unknown'}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>

          <FormSection
            title="Closing soon"
            description="Deadlines in the next 30 days, earliest first."
          >
            {analytics.closingSoonList.length === 0 ? (
              <p className="text-sm text-muted">No deadline falls in the next 30 days.</p>
            ) : (
              <ul className="divide-y divide-line">
                {analytics.closingSoonList.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-3"
                  >
                    <Link
                      href={`/opportunities/${row.slug}`}
                      className="text-cream hover:text-gold-200"
                    >
                      {row.title}
                    </Link>
                    <span className="text-xs text-muted">
                      Closes {formatDate(row.closesAt) ?? 'unknown'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>

          <MetricDefinitions surface="catalogue" />

          <ExportLinks
            reports={[{ report: 'catalogue', rows: 'one row per record' }]}
            range={range}
          />
        </>
      )}
    </div>
  );
}
