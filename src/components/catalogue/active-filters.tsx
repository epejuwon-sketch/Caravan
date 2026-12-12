import Link from 'next/link';
import { catalogueHref, type CatalogueSearch } from '@/modules/discovery/search-params';
import { CATALOGUE_STATUS_LABELS } from '@/modules/discovery/labels';
import {
  APPLICANT_TYPE_LABELS,
  FUNDING_MODEL_LABELS,
  FUNDING_TYPE_LABELS,
} from '@/modules/opportunities/labels';
import type { CatalogueFacets } from '@/modules/opportunities/repository';

type Chip = { key: string; label: string; href: string };

/**
 * Removable chips for every active filter. Each chip links to the same catalogue
 * without that one filter, so filtering works without JavaScript and the URL is
 * always the source of truth.
 */
export function ActiveFilters({
  values,
  facets,
}: {
  values: CatalogueSearch;
  facets: CatalogueFacets;
}) {
  const chips: Chip[] = [];

  if (values.query) {
    chips.push({
      key: 'q',
      label: `“${values.query}”`,
      href: catalogueHref(values, { query: undefined }),
    });
  }

  for (const type of values.fundingTypes) {
    chips.push({
      key: `type-${type}`,
      label: FUNDING_TYPE_LABELS[type],
      href: catalogueHref(values, {
        fundingTypes: values.fundingTypes.filter((entry) => entry !== type),
      }),
    });
  }

  for (const slug of values.categorySlugs) {
    const name = facets.categories.find((category) => category.slug === slug)?.name ?? slug;
    chips.push({
      key: `category-${slug}`,
      label: name,
      href: catalogueHref(values, {
        categorySlugs: values.categorySlugs.filter((entry) => entry !== slug),
      }),
    });
  }

  for (const code of values.countryCodes) {
    const name = facets.countries.find((country) => country.code === code)?.name ?? code;
    chips.push({
      key: `country-${code}`,
      label: name,
      href: catalogueHref(values, {
        countryCodes: values.countryCodes.filter((entry) => entry !== code),
      }),
    });
  }

  if (values.regionCode) {
    const name =
      facets.regions.find((region) => region.code === values.regionCode)?.name ?? values.regionCode;
    chips.push({
      key: 'region',
      label: name,
      href: catalogueHref(values, { regionCode: undefined }),
    });
  }

  for (const applicant of values.applicantTypes) {
    chips.push({
      key: `applicant-${applicant}`,
      label: APPLICANT_TYPE_LABELS[applicant],
      href: catalogueHref(values, {
        applicantTypes: values.applicantTypes.filter((entry) => entry !== applicant),
      }),
    });
  }

  if (values.fundingModel) {
    chips.push({
      key: 'model',
      label: FUNDING_MODEL_LABELS[values.fundingModel],
      href: catalogueHref(values, { fundingModel: undefined }),
    });
  }

  if (values.providerSlug) {
    const name =
      facets.providers.find((provider) => provider.slug === values.providerSlug)?.name ??
      values.providerSlug;
    chips.push({
      key: 'provider',
      label: name,
      href: catalogueHref(values, { providerSlug: undefined }),
    });
  }

  if (values.currencyCode) {
    chips.push({
      key: 'currency',
      label: `Currency: ${values.currencyCode}`,
      href: catalogueHref(values, { currencyCode: undefined }),
    });
  }

  if (values.amountMin || values.amountMax) {
    const range = `${values.amountMin ?? '0'}–${values.amountMax ?? 'any'}`;
    chips.push({
      key: 'amount',
      label: `Award: ${range}${values.currencyCode ? ` ${values.currencyCode}` : ''}`,
      href: catalogueHref(values, { amountMin: undefined, amountMax: undefined }),
    });
  }

  if (values.closesFrom || values.closesTo) {
    const range = `${values.closesFrom ?? 'any'} → ${values.closesTo ?? 'any'}`;
    chips.push({
      key: 'deadline',
      label: `Deadline: ${range}`,
      href: catalogueHref(values, { closesFrom: undefined, closesTo: undefined }),
    });
  }

  if (values.status) {
    chips.push({
      key: 'status',
      label: CATALOGUE_STATUS_LABELS[values.status],
      href: catalogueHref(values, { status: undefined }),
    });
  }

  if (chips.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map((chip) => (
        <Link
          key={chip.key}
          href={chip.href}
          className="inline-flex items-center gap-2 rounded-sm border border-line-strong bg-ink-800 px-3 py-1.5 text-xs text-cream transition-colors hover:border-gold-500 hover:text-gold-200"
          aria-label={`Remove filter: ${chip.label}`}
        >
          <span>{chip.label}</span>
          <span aria-hidden="true" className="text-gold-400">
            ×
          </span>
        </Link>
      ))}
      <Link
        href="/opportunities"
        className="text-xs text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-gold-300"
      >
        Clear all filters
      </Link>
    </div>
  );
}
