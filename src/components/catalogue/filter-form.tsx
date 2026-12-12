import Link from 'next/link';
import type { CatalogueFacets } from '@/modules/opportunities/repository';
import { CATALOGUE_STATUSES, type CatalogueSearch } from '@/modules/discovery/search-params';
import { CATALOGUE_STATUS_LABELS } from '@/modules/discovery/labels';
import {
  APPLICANT_TYPE_LABELS,
  FUNDING_MODEL_LABELS,
  FUNDING_TYPE_LABELS,
  SELECTABLE_FUNDING_TYPES,
} from '@/modules/opportunities/labels';
import { applicantType, fundingModel } from '@/server/db/schema/enums';

const REJECTED_LABELS: Record<string, string> = {
  q: 'search term',
  type: 'funding type',
  category: 'category',
  country: 'country',
  region: 'region',
  applicant: 'applicant type',
  model: 'funding model',
  provider: 'funding provider',
  currency: 'currency',
  min: 'minimum amount',
  max: 'maximum amount',
  closes_from: 'closing date (from)',
  closes_to: 'closing date (to)',
  status: 'availability',
  sort: 'sort order',
  page: 'page number',
};

const controlClass =
  'w-full rounded-sm border border-line-strong bg-ink-950 px-3 py-2 text-sm text-cream placeholder:text-muted focus:border-gold-500';
const labelClass = 'block text-xs font-semibold tracking-wide text-muted uppercase';
const groupClass = 'rounded-sm border border-line bg-ink-900 p-4';

function CheckboxGroup({
  legend,
  name,
  options,
  selected,
}: {
  legend: string;
  name: string;
  options: { value: string; label: string }[];
  selected: string[];
}) {
  if (options.length === 0) {
    return (
      <fieldset className={groupClass}>
        <legend className={labelClass}>{legend}</legend>
        <p className="mt-2 text-sm text-muted">
          No published opportunity has a value here yet, so this filter would return nothing.
        </p>
      </fieldset>
    );
  }

  return (
    <fieldset className={groupClass}>
      <legend className={labelClass}>{legend}</legend>
      <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-start gap-2 text-sm text-muted-strong"
          >
            <input
              type="checkbox"
              name={name}
              value={option.value}
              defaultChecked={selected.includes(option.value)}
              className="mt-0.5 size-4 rounded-sm border border-line-strong bg-ink-950 accent-gold-500"
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The catalogue filter form. A plain GET form: every control maps to a documented
 * query parameter, so results are shareable and work without JavaScript.
 */
export function CatalogueFilterForm({
  values,
  facets,
  rejected,
}: {
  values: CatalogueSearch;
  facets: CatalogueFacets;
  rejected: string[];
}) {
  return (
    <form method="get" action="/opportunities" aria-label="Filter opportunities">
      {values.sort !== (values.query ? 'relevance' : 'deadline') ? (
        <input type="hidden" name="sort" value={values.sort} />
      ) : null}

      {/* The search box above the results owns the query; applying a filter keeps it. */}
      {values.query ? <input type="hidden" name="q" value={values.query} /> : null}

      <div className="space-y-4">
        <CheckboxGroup
          legend="Funding type"
          name="type"
          options={SELECTABLE_FUNDING_TYPES.filter((type) => type !== 'other').map((type) => ({
            value: type,
            label: FUNDING_TYPE_LABELS[type],
          }))}
          selected={values.fundingTypes}
        />

        <CheckboxGroup
          legend="Category"
          name="category"
          options={facets.categories.map((category) => ({
            value: category.slug,
            label: category.name,
          }))}
          selected={values.categorySlugs}
        />

        <CheckboxGroup
          legend="Applicant type"
          name="applicant"
          options={applicantType.enumValues.map((type) => ({
            value: type,
            label: APPLICANT_TYPE_LABELS[type],
          }))}
          selected={values.applicantTypes}
        />

        <CheckboxGroup
          legend="Country"
          name="country"
          options={facets.countries.map((country) => ({
            value: country.code,
            label: country.name,
          }))}
          selected={values.countryCodes}
        />

        <div className={groupClass}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="filter-region" className={labelClass}>
                Region
              </label>
              <select
                id="filter-region"
                name="region"
                defaultValue={values.regionCode ?? ''}
                className={`mt-2 ${controlClass}`}
              >
                <option value="">All regions</option>
                {facets.regions.map((region) => (
                  <option key={region.code} value={region.code}>
                    {region.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="filter-provider" className={labelClass}>
                Funding provider
              </label>
              <select
                id="filter-provider"
                name="provider"
                defaultValue={values.providerSlug ?? ''}
                className={`mt-2 ${controlClass}`}
              >
                <option value="">All providers</option>
                {facets.providers.map((provider) => (
                  <option key={provider.slug} value={provider.slug}>
                    {provider.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="filter-model" className={labelClass}>
                Funding model
              </label>
              <select
                id="filter-model"
                name="model"
                defaultValue={values.fundingModel ?? ''}
                className={`mt-2 ${controlClass}`}
              >
                <option value="">Any model</option>
                {fundingModel.enumValues.map((model) => (
                  <option key={model} value={model}>
                    {FUNDING_MODEL_LABELS[model]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="filter-status" className={labelClass}>
                Availability
              </label>
              <select
                id="filter-status"
                name="status"
                defaultValue={values.status ?? ''}
                className={`mt-2 ${controlClass}`}
              >
                <option value="">Any availability</option>
                {CATALOGUE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {CATALOGUE_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className={groupClass}>
          <p className={labelClass}>Award amount</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="filter-currency" className="block text-xs text-muted">
                Currency
              </label>
              <select
                id="filter-currency"
                name="currency"
                defaultValue={values.currencyCode ?? ''}
                className={`mt-1 ${controlClass}`}
                aria-describedby="filter-currency-hint"
              >
                <option value="">Any currency</option>
                {facets.currencies.map((currency) => (
                  <option key={currency.code} value={currency.code}>
                    {currency.code} — {currency.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="filter-min" className="block text-xs text-muted">
                Minimum
              </label>
              <input
                id="filter-min"
                name="min"
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                defaultValue={values.amountMin ?? ''}
                className={`mt-1 ${controlClass}`}
              />
            </div>
            <div>
              <label htmlFor="filter-max" className="block text-xs text-muted">
                Maximum
              </label>
              <input
                id="filter-max"
                name="max"
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                defaultValue={values.amountMax ?? ''}
                className={`mt-1 ${controlClass}`}
              />
            </div>
          </div>
          <p id="filter-currency-hint" className="mt-2 text-xs text-muted">
            Amount filters need a currency, and only match records that publish an amount. A record
            with no stated amount never matches.
          </p>
        </div>

        <div className={groupClass}>
          <p className={labelClass}>Deadline</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="filter-closes-from" className="block text-xs text-muted">
                Closing on or after
              </label>
              <input
                id="filter-closes-from"
                name="closes_from"
                type="date"
                defaultValue={values.closesFrom ?? ''}
                className={`mt-1 ${controlClass}`}
              />
            </div>
            <div>
              <label htmlFor="filter-closes-to" className="block text-xs text-muted">
                Closing on or before
              </label>
              <input
                id="filter-closes-to"
                name="closes_to"
                type="date"
                defaultValue={values.closesTo ?? ''}
                className={`mt-1 ${controlClass}`}
              />
            </div>
          </div>
        </div>

        {rejected.length > 0 ? (
          <p
            role="status"
            className="rounded-sm border border-amber-700/60 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
          >
            These filters were ignored because their values were not valid:{' '}
            {rejected.map((key) => REJECTED_LABELS[key] ?? key).join(', ')}.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-sm border border-gold-500 bg-gold-500 px-5 py-2.5 text-sm font-semibold text-ink-950 transition-colors hover:border-gold-400 hover:bg-gold-400"
          >
            Apply filters
          </button>
          <Link
            href="/opportunities"
            className="text-sm text-muted-strong underline decoration-line-strong underline-offset-4 transition-colors hover:text-gold-300"
          >
            Clear all
          </Link>
        </div>
      </div>
    </form>
  );
}
