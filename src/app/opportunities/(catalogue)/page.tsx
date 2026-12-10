import type { Metadata } from 'next';
import { EmptyState } from '@/components/empty-state';
import { OpportunityCard } from '@/components/opportunity-card';
import { ActiveFilters } from '@/components/catalogue/active-filters';
import { CatalogueFilterForm } from '@/components/catalogue/filter-form';
import { FilterPanel } from '@/components/catalogue/filter-panel';
import { Pagination } from '@/components/catalogue/pagination';
import { SortSelect } from '@/components/catalogue/sort-select';
import { ButtonLink } from '@/components/ui/button-link';
import {
  catalogueHref,
  hasActiveFilters,
  PAGE_SIZE,
  parseCatalogueSearchParams,
  type CatalogueSearch,
  type SearchParamInput,
} from '@/modules/discovery/search-params';
import { BROWSE_SORTS, CATALOGUE_SORT_LABELS, SEARCH_SORTS } from '@/modules/discovery/labels';
import { loadCatalogue } from '@/modules/opportunities/catalogue';

export const dynamic = 'force-dynamic';

function describeFilters(values: CatalogueSearch): string {
  const parts: string[] = [];
  if (values.fundingTypes.length > 0) parts.push(values.fundingTypes.join(', '));
  if (values.countryCodes.length > 0) parts.push(`in ${values.countryCodes.join(', ')}`);
  if (values.applicantTypes.length > 0) parts.push(`for ${values.applicantTypes.join(', ')}`);
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SearchParamInput>;
}): Promise<Metadata> {
  const { values } = parseCatalogueSearchParams(await searchParams);
  const filtered = hasActiveFilters(values) || values.page > 1;

  return {
    title: values.query ? `“${values.query}” in the funding catalogue` : 'Funding opportunities',
    description: values.query
      ? `Verified funding opportunities matching “${values.query}”${describeFilters(values)}. Every listing is checked against its official source.`
      : 'Search verified grants, loans, equity funding, prizes, scholarships, fellowships, procurement and research funding opportunities. Every listing is checked against its official source.',
    alternates: { canonical: '/opportunities' },
    // Filtered and paged views are duplicates of the catalogue for a crawler.
    ...(filtered ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title: 'Funding opportunities on CARAVAN',
      description:
        'Verified funding opportunities for individuals, businesses, NGOs, hospitals, universities and public institutions.',
      url: '/opportunities',
    },
  };
}

function HiddenFilters({ values }: { values: CatalogueSearch }) {
  return (
    <>
      {values.fundingTypes.map((type) => (
        <input key={`type-${type}`} type="hidden" name="type" value={type} />
      ))}
      {values.categorySlugs.map((slug) => (
        <input key={`category-${slug}`} type="hidden" name="category" value={slug} />
      ))}
      {values.countryCodes.map((code) => (
        <input key={`country-${code}`} type="hidden" name="country" value={code} />
      ))}
      {values.applicantTypes.map((applicant) => (
        <input key={`applicant-${applicant}`} type="hidden" name="applicant" value={applicant} />
      ))}
      {values.regionCode ? <input type="hidden" name="region" value={values.regionCode} /> : null}
      {values.fundingModel ? (
        <input type="hidden" name="model" value={values.fundingModel} />
      ) : null}
      {values.providerSlug ? (
        <input type="hidden" name="provider" value={values.providerSlug} />
      ) : null}
      {values.currencyCode ? (
        <input type="hidden" name="currency" value={values.currencyCode} />
      ) : null}
      {values.amountMin ? <input type="hidden" name="min" value={values.amountMin} /> : null}
      {values.amountMax ? <input type="hidden" name="max" value={values.amountMax} /> : null}
      {values.closesFrom ? (
        <input type="hidden" name="closes_from" value={values.closesFrom} />
      ) : null}
      {values.closesTo ? <input type="hidden" name="closes_to" value={values.closesTo} /> : null}
      {values.status ? <input type="hidden" name="status" value={values.status} /> : null}
      {values.sort !== (values.query ? 'relevance' : 'deadline') ? (
        <input type="hidden" name="sort" value={values.sort} />
      ) : null}
    </>
  );
}

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamInput>;
}) {
  const params = await searchParams;
  const { values, rejected } = parseCatalogueSearchParams(params);
  const catalogue = await loadCatalogue(values);

  const hasFilters = hasActiveFilters(values);
  const sortOptions = (values.query ? SEARCH_SORTS : BROWSE_SORTS).map((sort) => ({
    value: sort,
    label: CATALOGUE_SORT_LABELS[sort],
  }));
  const sortHrefs = Object.fromEntries(
    (values.query ? SEARCH_SORTS : BROWSE_SORTS).map((sort) => [
      sort,
      catalogueHref(values, { sort }),
    ]),
  );

  const total = catalogue.status === 'ok' ? catalogue.total : 0;
  const page = catalogue.status === 'ok' ? catalogue.page : values.page;
  const pageSize = catalogue.status === 'ok' ? catalogue.pageSize : PAGE_SIZE;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const firstResult = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastResult =
    catalogue.status === 'ok' ? firstResult + catalogue.opportunities.length - 1 : 0;
  const pageOutOfRange =
    catalogue.status === 'ok' && total > 0 && catalogue.opportunities.length === 0;

  return (
    <div className="container-page py-10 md:py-16">
      <header className="max-w-3xl space-y-4">
        <p className="eyebrow">Public catalogue</p>
        <h1 className="font-display text-4xl text-cream md:text-5xl">Funding opportunities</h1>
        <p className="text-sm leading-relaxed text-muted-strong">
          Every listing below has been checked against its official source by a CARAVAN reviewer.
          Records awaiting verification, withdrawn or expired listings are never shown.
        </p>
      </header>

      <form
        method="get"
        action="/opportunities"
        role="search"
        aria-label="Search opportunities"
        className="mt-8 flex flex-col gap-3 sm:flex-row"
      >
        <HiddenFilters values={values} />
        <div className="flex-1">
          <label htmlFor="catalogue-q" className="sr-only">
            Search funding opportunities
          </label>
          <input
            id="catalogue-q"
            name="q"
            type="search"
            maxLength={120}
            defaultValue={values.query ?? ''}
            placeholder="Search grants, providers, sectors…"
            className="w-full rounded-sm border border-line-strong bg-ink-950 px-4 py-3 text-base text-cream placeholder:text-muted focus:border-gold-500"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center rounded-sm border border-gold-500 bg-gold-500 px-6 py-3 text-sm font-semibold text-ink-950 transition-colors hover:border-gold-400 hover:bg-gold-400"
        >
          Search
        </button>
      </form>

      <div className="mt-8 grid gap-8 lg:grid-cols-[19rem_1fr]">
        <aside aria-label="Filters" className="lg:sticky lg:top-6 lg:self-start">
          <FilterPanel activeCount={countActiveFilters(values)}>
            <CatalogueFilterForm
              values={values}
              facets={
                catalogue.status === 'ok'
                  ? catalogue.facets
                  : { categories: [], countries: [], providers: [], currencies: [], regions: [] }
              }
              rejected={rejected}
            />
          </FilterPanel>
        </aside>

        <section aria-live="polite" aria-busy={false}>
          {catalogue.status !== 'ok' ? (
            <EmptyState
              title={
                catalogue.status === 'unconfigured'
                  ? 'The catalogue is not connected in this environment'
                  : 'The catalogue is temporarily unavailable'
              }
              description={
                catalogue.status === 'unconfigured'
                  ? 'This deployment has no database configured, so opportunities cannot be loaded. This is a configuration issue, not an empty catalogue.'
                  : 'We could not load opportunities right now. No partial or unverified data is shown. Please try again shortly.'
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm text-muted">
                  {total === 0
                    ? 'No published opportunities match this search.'
                    : `Showing ${firstResult.toLocaleString('en-GB')}–${lastResult.toLocaleString('en-GB')} of ${total.toLocaleString('en-GB')} published ${
                        total === 1 ? 'opportunity' : 'opportunities'
                      }`}
                </p>
                <SortSelect value={values.sort} options={sortOptions} hrefs={sortHrefs} />
              </div>

              {hasFilters ? (
                <div className="mt-4">
                  <ActiveFilters values={values} facets={catalogue.facets} />
                </div>
              ) : null}

              {pageOutOfRange ? (
                <div className="mt-6">
                  <EmptyState
                    title="This page is past the end of the results"
                    description={`There ${total === 1 ? 'is' : 'are'} only ${total} matching ${
                      total === 1 ? 'opportunity' : 'opportunities'
                    }, so page ${page} is empty.`}
                    action={
                      <ButtonLink href={catalogueHref(values, { page: 1 })} variant="secondary">
                        Back to the first page
                      </ButtonLink>
                    }
                  />
                </div>
              ) : catalogue.opportunities.length === 0 ? (
                <div className="mt-6">
                  <EmptyState
                    title={
                      hasFilters
                        ? 'No opportunities match these filters'
                        : 'No opportunities have been published yet'
                    }
                    description={
                      hasFilters
                        ? 'Try a broader search, fewer filters or a different funding type. Filters never match records that do not state the information you asked for.'
                        : 'CARAVAN only publishes an opportunity after a reviewer has verified the official source. New listings will appear here once that check is complete.'
                    }
                    action={
                      hasFilters ? (
                        <ButtonLink href="/opportunities" variant="secondary">
                          Clear all filters
                        </ButtonLink>
                      ) : (
                        <ButtonLink href="/#verification" variant="secondary">
                          Read the verification policy
                        </ButtonLink>
                      )
                    }
                  />
                </div>
              ) : (
                <ul className="mt-6 grid list-none gap-4 md:grid-cols-2">
                  {catalogue.opportunities.map((opportunity) => (
                    <li key={opportunity.id} className="h-full">
                      <OpportunityCard opportunity={opportunity} />
                    </li>
                  ))}
                </ul>
              )}

              {!pageOutOfRange ? (
                <Pagination values={values} page={page} totalPages={totalPages} />
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function countActiveFilters(values: CatalogueSearch): number {
  return (
    values.fundingTypes.length +
    values.categorySlugs.length +
    values.countryCodes.length +
    values.applicantTypes.length +
    (values.query ? 1 : 0) +
    (values.regionCode ? 1 : 0) +
    (values.fundingModel ? 1 : 0) +
    (values.providerSlug ? 1 : 0) +
    (values.currencyCode ? 1 : 0) +
    (Boolean(values.amountMin) || Boolean(values.amountMax) ? 1 : 0) +
    (Boolean(values.closesFrom) || Boolean(values.closesTo) ? 1 : 0) +
    (values.status ? 1 : 0)
  );
}
