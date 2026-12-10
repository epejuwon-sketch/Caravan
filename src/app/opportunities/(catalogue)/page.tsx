import type { Metadata } from 'next';
import { EmptyState } from '@/components/empty-state';
import { OpportunityCard } from '@/components/opportunity-card';
import { ButtonLink } from '@/components/ui/button-link';
import {
  parseCatalogueSearchParams,
  type SearchParamInput,
} from '@/modules/discovery/search-params';
import { getDb } from '@/server/db/client';
import { loadCatalogue } from '@/modules/opportunities/catalogue';
import { listActiveCountries } from '@/modules/opportunities/repository';
import { APPLICANT_TYPE_LABELS, FUNDING_TYPE_LABELS } from '@/modules/opportunities/labels';
import { applicantType, fundingType } from '@/server/db/schema/enums';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Opportunity catalogue',
  description:
    'Browse verified grants, loans, prizes, scholarships, fellowships, procurement and research funding opportunities.',
};

async function loadCountryOptions(): Promise<{ code: string; name: string }[]> {
  try {
    return await listActiveCountries(getDb());
  } catch {
    return [];
  }
}

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamInput>;
}) {
  const params = await searchParams;
  const { values, rejected } = parseCatalogueSearchParams(params);
  const [catalogue, countryOptions] = await Promise.all([
    loadCatalogue({
      ...(values.query ? { query: values.query } : {}),
      ...(values.fundingType ? { fundingType: values.fundingType } : {}),
      ...(values.countryCode ? { countryCode: values.countryCode } : {}),
      ...(values.applicantType ? { applicantType: values.applicantType } : {}),
    }),
    loadCountryOptions(),
  ]);

  const hasFilters = Boolean(
    values.query || values.fundingType || values.countryCode || values.applicantType,
  );

  return (
    <div className="container-page py-12 md:py-16">
      <header className="max-w-3xl space-y-4">
        <p className="eyebrow">Public catalogue</p>
        <h1 className="font-display text-4xl text-cream md:text-5xl">Funding opportunities</h1>
        <p className="text-sm leading-relaxed text-muted-strong">
          Every listing below has been checked against its official source by a CARAVAN reviewer.
          Records awaiting verification are never shown.
        </p>
      </header>

      <form
        method="get"
        action="/opportunities"
        className="mt-10 rounded-sm border border-line bg-ink-900 p-5"
        aria-label="Filter opportunities"
      >
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label
              htmlFor="filter-q"
              className="block text-xs font-semibold tracking-wide text-muted uppercase"
            >
              Search
            </label>
            <input
              id="filter-q"
              name="q"
              type="search"
              maxLength={120}
              defaultValue={values.query ?? ''}
              placeholder="Title or summary"
              className="w-full rounded-sm border border-line-strong bg-ink-950 px-3 py-2 text-sm text-cream placeholder:text-muted focus:border-gold-500"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="filter-type"
              className="block text-xs font-semibold tracking-wide text-muted uppercase"
            >
              Funding type
            </label>
            <select
              id="filter-type"
              name="type"
              defaultValue={values.fundingType ?? ''}
              className="w-full rounded-sm border border-line-strong bg-ink-950 px-3 py-2 text-sm text-cream focus:border-gold-500"
            >
              <option value="">All funding types</option>
              {fundingType.enumValues.map((type) => (
                <option key={type} value={type}>
                  {FUNDING_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="filter-applicant"
              className="block text-xs font-semibold tracking-wide text-muted uppercase"
            >
              Applicant type
            </label>
            <select
              id="filter-applicant"
              name="applicant"
              defaultValue={values.applicantType ?? ''}
              className="w-full rounded-sm border border-line-strong bg-ink-950 px-3 py-2 text-sm text-cream focus:border-gold-500"
            >
              <option value="">All applicant types</option>
              {applicantType.enumValues.map((type) => (
                <option key={type} value={type}>
                  {APPLICANT_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="filter-country"
              className="block text-xs font-semibold tracking-wide text-muted uppercase"
            >
              Country
            </label>
            <select
              id="filter-country"
              name="country"
              defaultValue={values.countryCode ?? ''}
              className="w-full rounded-sm border border-line-strong bg-ink-950 px-3 py-2 text-sm text-cream focus:border-gold-500"
            >
              <option value="">All countries</option>
              {countryOptions.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-sm border border-gold-500 bg-gold-500 px-5 py-2.5 text-sm font-semibold text-ink-950 transition-colors hover:border-gold-400 hover:bg-gold-400"
          >
            Apply filters
          </button>
          {hasFilters ? (
            <ButtonLink href="/opportunities" variant="quiet" className="px-2 py-2.5">
              Clear filters
            </ButtonLink>
          ) : null}
        </div>
      </form>

      {rejected.length > 0 ? (
        <p
          role="status"
          className="mt-4 rounded-sm border border-amber-700/60 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          Some filters were ignored because their values were not valid: {rejected.join(', ')}.
        </p>
      ) : null}

      <section aria-live="polite" className="mt-10">
        {catalogue.status === 'ok' ? (
          <>
            <p className="text-sm text-muted">
              {catalogue.opportunities.length === 0
                ? 'No published opportunities match this search.'
                : `${catalogue.opportunities.length} published ${
                    catalogue.opportunities.length === 1 ? 'opportunity' : 'opportunities'
                  }`}
            </p>
            {catalogue.opportunities.length > 0 ? (
              <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {catalogue.opportunities.map((opportunity) => (
                  <OpportunityCard key={opportunity.id} opportunity={opportunity} />
                ))}
              </div>
            ) : (
              <div className="mt-5">
                <EmptyState
                  title={
                    hasFilters
                      ? 'No opportunities match these filters'
                      : 'No opportunities have been published yet'
                  }
                  description={
                    hasFilters
                      ? 'Try a broader search, a different funding type or remove the country filter.'
                      : 'CARAVAN only publishes an opportunity after a reviewer has verified the official source. New listings will appear here once that check is complete.'
                  }
                  action={
                    hasFilters ? (
                      <ButtonLink href="/opportunities" variant="secondary">
                        Clear filters
                      </ButtonLink>
                    ) : (
                      <ButtonLink href="/#verification" variant="secondary">
                        Read the verification policy
                      </ButtonLink>
                    )
                  }
                />
              </div>
            )}
          </>
        ) : (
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
        )}
      </section>
    </div>
  );
}
