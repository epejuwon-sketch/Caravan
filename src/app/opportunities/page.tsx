import Link from "next/link";

import { FinalCta } from "@/components/home/final-cta";
import { CategoryGrid } from "@/components/opportunities/category-grid";
import { ButtonLink } from "@/components/ui/button-link";
import { Callout, EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { FINANCIAL_INSTRUMENTS } from "@/content/financial-instruments";
import { FUNDING_CATEGORIES, findFundingCategory } from "@/content/funding-categories";
import { getPublicPage } from "@/content/pages";
import { logger } from "@/lib/logger";
import { pageMetadata } from "@/lib/seo";
import { getDatabase } from "@/modules/database/client";
import { listCountries } from "@/modules/database/repositories/geography";
import { listApplicantTypes } from "@/modules/database/repositories/reference";
import type {
  ApplicantType,
  Country,
  FinancialInstrument,
} from "@/modules/database/schema";
import { computeAvailability, formatFunding } from "@/modules/opportunities/availability";
import { getCatalogue, type CataloguePage } from "@/modules/opportunities/service";

const page = getPublicPage("/opportunities");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

// The catalogue is a live database read; it must never be baked into the build.
export const dynamic = "force-dynamic";

const RECORD_FIELDS = [
  "Opportunity title and funder",
  "Official source URL",
  "Geographic and applicant eligibility",
  "Funding amount or structure, with currency",
  "Opening and closing dates",
  "Application requirements and documents",
  "Source evidence and last-checked date",
  "Verification status and discovery provenance",
];

interface CatalogueData {
  readonly catalogue: CataloguePage;
  readonly countries: Country[];
  readonly beneficiaries: ApplicantType[];
  readonly failed: boolean;
}

function readParam(value: string | string[] | undefined): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate) return undefined;
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function buildHref(filters: {
  q?: string | undefined;
  category?: string | undefined;
  country?: string | undefined;
  beneficiary?: string | undefined;
  instrument?: string | undefined;
  page?: number | undefined;
}): string {
  const search = new URLSearchParams();
  if (filters.q) search.set("q", filters.q);
  if (filters.category) search.set("category", filters.category);
  if (filters.country) search.set("country", filters.country);
  if (filters.beneficiary) search.set("beneficiary", filters.beneficiary);
  if (filters.instrument) search.set("instrument", filters.instrument);
  if (filters.page && filters.page > 1) search.set("page", String(filters.page));
  const query = search.toString();
  return query ? `/opportunities?${query}` : "/opportunities";
}

async function loadCatalogue(filters: {
  q?: string | undefined;
  category?: string | undefined;
  country?: string | undefined;
  beneficiary?: string | undefined;
  instrument?: FinancialInstrument | undefined;
  page?: number | undefined;
}): Promise<CatalogueData> {
  try {
    const db = getDatabase();
    const [catalogue, countries, beneficiaries] = await Promise.all([
      getCatalogue(db, {
        ...(filters.q ? { query: filters.q } : {}),
        ...(filters.category ? { categorySlug: filters.category } : {}),
        ...(filters.country ? { countryCode: filters.country } : {}),
        ...(filters.beneficiary ? { beneficiaryTypeSlug: filters.beneficiary } : {}),
        ...(filters.instrument ? { financialInstrument: filters.instrument } : {}),
        ...(filters.page ? { page: filters.page } : {}),
      }),
      listCountries(db),
      listApplicantTypes(db, { activeOnly: true }),
    ]);
    return { catalogue, countries, beneficiaries, failed: false };
  } catch (error) {
    logger.error("Opportunity catalogue query failed.", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return {
      catalogue: {
        result: { items: [], total: 0, limit: 12, offset: 0 },
        page: 1,
        pageCount: 1,
      },
      countries: [],
      beneficiaries: [],
      failed: true,
    };
  }
}

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const q = readParam(params.q);
  const categorySlug = readParam(params.category);
  const countryCode = readParam(params.country);
  const beneficiarySlug = readParam(params.beneficiary);
  const instrumentParam = readParam(params.instrument);
  const instrument = FINANCIAL_INSTRUMENTS.find(
    (entry) => entry.value === instrumentParam,
  )?.value;
  const pageNumber = Number(readParam(params.page) ?? "1");
  const requestedPage = Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1;

  const category = categorySlug ? findFundingCategory(categorySlug) : undefined;
  const { catalogue, countries, beneficiaries, failed } = await loadCatalogue({
    q,
    category: categorySlug,
    country: countryCode,
    beneficiary: beneficiarySlug,
    instrument,
    page: requestedPage,
  });

  const filtersActive = Boolean(
    q || categorySlug || countryCode || beneficiarySlug || instrument,
  );
  const opportunities = catalogue.result.items;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Opportunities"
          title={category ? category.name : "Funding opportunities"}
          lead={
            category
              ? category.summary
              : "Every listing is checked against the funder's own publication before it appears, and each one shows the source CARAVAN relied on."
          }
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/opportunities", label: "Opportunities" },
            ...(category
              ? [
                  {
                    href: `/opportunities?category=${category.slug}`,
                    label: category.name,
                  },
                ]
              : []),
          ]}
        >
          <p className="text-sm text-caravan-muted">
            <span className="font-mono text-caravan-gold">{catalogue.result.total}</span>{" "}
            verified {catalogue.result.total === 1 ? "opportunity" : "opportunities"}{" "}
            published
            {filtersActive ? " matching your filters" : ""}
          </p>
        </PageHeader>
      </div>

      <Section id="browse" eyebrow="Browse" title="Filter the catalogue">
        <form
          method="get"
          action="/opportunities"
          className="grid gap-5 rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal/70 p-5 sm:p-7 lg:grid-cols-4"
        >
          <div className="flex flex-col gap-2 text-sm text-caravan-muted lg:col-span-2">
            <label htmlFor="catalogue-q">Search</label>
            <input
              id="catalogue-q"
              type="search"
              name="q"
              defaultValue={q ?? ""}
              placeholder="Funder, programme or keyword"
              className="rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink transition-colors hover:border-caravan-line focus-visible:border-caravan-gold"
            />
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted">
            <label htmlFor="catalogue-category">Category</label>
            <select
              id="catalogue-category"
              name="category"
              defaultValue={categorySlug ?? ""}
              className="rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink transition-colors hover:border-caravan-line focus-visible:border-caravan-gold"
            >
              <option value="">All categories</option>
              {FUNDING_CATEGORIES.map((entry) => (
                <option key={entry.slug} value={entry.slug}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted">
            <label htmlFor="catalogue-country">Country</label>
            <select
              id="catalogue-country"
              name="country"
              defaultValue={countryCode ?? ""}
              className="rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink transition-colors hover:border-caravan-line focus-visible:border-caravan-gold"
            >
              <option value="">All countries</option>
              {countries.map((entry) => (
                <option key={entry.code} value={entry.code}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted lg:col-span-2">
            <label htmlFor="catalogue-beneficiary">Who it is for</label>
            <select
              id="catalogue-beneficiary"
              name="beneficiary"
              defaultValue={beneficiarySlug ?? ""}
              className="rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink transition-colors hover:border-caravan-line focus-visible:border-caravan-gold"
            >
              <option value="">Any applicant type</option>
              {beneficiaries.map((entry) => (
                <option key={entry.slug} value={entry.slug}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted lg:col-span-2">
            <label htmlFor="catalogue-instrument">What you receive</label>
            <select
              id="catalogue-instrument"
              name="instrument"
              defaultValue={instrument ?? ""}
              className="rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink transition-colors hover:border-caravan-line focus-visible:border-caravan-gold"
            >
              <option value="">Any instrument</option>
              {FINANCIAL_INSTRUMENTS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end gap-3 lg:col-span-2">
            <button
              type="submit"
              className="rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright"
            >
              Apply filters
            </button>
            {filtersActive ? (
              <Link
                href="/opportunities"
                className="text-sm text-caravan-muted no-underline hover:text-caravan-ink"
              >
                Clear filters
              </Link>
            ) : null}
          </div>
        </form>

        <nav aria-label="Funding categories" className="mt-8">
          <ul className="flex flex-wrap gap-2">
            <li>
              <Link
                href={buildHref({
                  q,
                  country: countryCode,
                  beneficiary: beneficiarySlug,
                  instrument,
                })}
                aria-current={categorySlug ? undefined : "page"}
                className={`inline-block rounded-full border px-4 py-2 text-sm no-underline transition-colors ${
                  categorySlug
                    ? "border-caravan-line text-caravan-muted hover:border-caravan-gold/50 hover:text-caravan-ink"
                    : "border-caravan-gold bg-caravan-gold/10 text-caravan-gold-bright"
                }`}
              >
                All categories
              </Link>
            </li>
            {FUNDING_CATEGORIES.map((entry) => {
              const active = entry.slug === categorySlug;
              return (
                <li key={entry.slug}>
                  <Link
                    href={buildHref({
                      q,
                      category: entry.slug,
                      country: countryCode,
                      beneficiary: beneficiarySlug,
                      instrument,
                    })}
                    aria-current={active ? "page" : undefined}
                    className={`inline-block rounded-full border px-4 py-2 text-sm no-underline transition-colors ${
                      active
                        ? "border-caravan-gold bg-caravan-gold/10 text-caravan-gold-bright"
                        : "border-caravan-line text-caravan-muted hover:border-caravan-gold/50 hover:text-caravan-ink"
                    }`}
                  >
                    {entry.name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-10">
          {failed ? (
            <Callout tone="warning" title="The catalogue is temporarily unavailable">
              <p>
                CARAVAN could not read the opportunity catalogue just now. Nothing has
                been substituted: the page shows no records rather than stale or invented
                ones. Please try again shortly.
              </p>
            </Callout>
          ) : opportunities.length === 0 ? (
            <EmptyState
              title={
                filtersActive
                  ? "No verified opportunities match these filters"
                  : "No verified opportunities published yet"
              }
              description={
                filtersActive
                  ? "Nothing matches the filters you selected. Clearing them will show the full catalogue."
                  : "The catalogue is live but empty. A record only appears once it has a named funder, an official source, a last-checked date and a human reviewer's sign-off."
              }
              note="No sample opportunities, invented amounts or placeholder funder logos are used on this page."
              action={
                filtersActive ? (
                  <ButtonLink href="/opportunities" variant="secondary" size="sm">
                    Clear filters
                  </ButtonLink>
                ) : (
                  <ButtonLink href="/contact" variant="secondary" size="sm">
                    Ask about coverage
                  </ButtonLink>
                )
              }
            />
          ) : (
            <ul className="grid gap-4">
              {opportunities.map((opportunity) => {
                const availability = computeAvailability({
                  status: "published",
                  opensAt: opportunity.opensAt,
                  closesAt: opportunity.closesAt,
                  rollingDeadline: opportunity.rollingDeadline,
                  lastSourceCheckedAt: opportunity.lastSourceCheckedAt,
                });
                return (
                  <li
                    key={opportunity.id}
                    className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6 transition-colors hover:border-caravan-gold/40 sm:p-7"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-semibold text-caravan-ink">
                          <Link
                            href={`/opportunities/${opportunity.slug}`}
                            className="no-underline hover:text-caravan-gold-bright"
                          >
                            {opportunity.title}
                          </Link>
                        </h3>
                        <p className="mt-1 text-sm text-caravan-muted">
                          {opportunity.providerName}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-3 py-1 text-xs whitespace-nowrap ${
                          availability.state === "open" ||
                          availability.state === "rolling"
                            ? "border-caravan-success/40 bg-caravan-success/10 text-caravan-success"
                            : availability.state === "opening_soon"
                              ? "border-caravan-gold/40 bg-caravan-gold/10 text-caravan-gold-bright"
                              : "border-caravan-line bg-caravan-graphite text-caravan-muted"
                        }`}
                      >
                        {availability.label}
                      </span>
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
                      {opportunity.summary}
                    </p>
                    <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
                      <div>
                        <dt className="text-xs tracking-wide text-caravan-muted uppercase">
                          Funding
                        </dt>
                        <dd className="font-medium text-caravan-gold-bright">
                          {formatFunding({
                            fundingMinMinor: opportunity.fundingMinMinor,
                            fundingMaxMinor: opportunity.fundingMaxMinor,
                            fixedAwardMinor: opportunity.fixedAwardMinor,
                            currencyCode: opportunity.currencyCode,
                          })}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs tracking-wide text-caravan-muted uppercase">
                          Availability
                        </dt>
                        <dd className="text-caravan-ink">{availability.detail}</dd>
                      </div>
                    </dl>
                  </li>
                );
              })}
            </ul>
          )}

          {catalogue.pageCount > 1 ? (
            <nav
              aria-label="Catalogue pages"
              className="mt-8 flex items-center justify-between text-sm"
            >
              {catalogue.page > 1 ? (
                <Link
                  href={buildHref({
                    q,
                    category: categorySlug,
                    country: countryCode,
                    beneficiary: beneficiarySlug,
                    page: catalogue.page - 1,
                  })}
                  className="text-caravan-gold no-underline hover:text-caravan-gold-bright"
                >
                  Previous page
                </Link>
              ) : (
                <span />
              )}
              <span className="text-caravan-muted">
                Page {catalogue.page} of {catalogue.pageCount}
              </span>
              {catalogue.page < catalogue.pageCount ? (
                <Link
                  href={buildHref({
                    q,
                    category: categorySlug,
                    country: countryCode,
                    beneficiary: beneficiarySlug,
                    page: catalogue.page + 1,
                  })}
                  className="text-caravan-gold no-underline hover:text-caravan-gold-bright"
                >
                  Next page
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </div>
      </Section>

      {category ? (
        <Section id="category-detail" eyebrow="Category" title={`About ${category.name}`}>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <h3 className="text-base font-semibold text-caravan-ink">Who it suits</h3>
              <p className="mt-2 text-sm leading-relaxed text-caravan-muted">
                {category.suits}
              </p>
            </Card>
            <Card>
              <h3 className="text-base font-semibold text-caravan-ink">
                Typical support
              </h3>
              <ul className="mt-2 space-y-1 text-sm leading-relaxed text-caravan-muted">
                {category.typicalSupport.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Card>
          </div>
        </Section>
      ) : (
        <Section
          id="categories"
          eyebrow="Categories"
          title="What the catalogue covers"
          description="Categories are a vocabulary for funding types, not a claim that each one is already populated."
        >
          <CategoryGrid categories={FUNDING_CATEGORIES} />
        </Section>
      )}

      <Section id="record" eyebrow="Standards" title="What every listing includes">
        <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
          <div>
            <ul className="grid gap-2 text-sm text-caravan-muted sm:grid-cols-2">
              {RECORD_FIELDS.map((field) => (
                <li key={field} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-2 size-1 shrink-0 rounded-full bg-caravan-gold"
                  />
                  {field}
                </li>
              ))}
            </ul>
            <p className="mt-6 text-sm">
              <Link
                href="/how-it-works#verification"
                className="font-semibold text-caravan-gold no-underline hover:text-caravan-gold-bright"
              >
                How verification works
              </Link>
            </p>
          </div>
          <Callout tone="info" title="What you will never see here">
            <p>
              Invented programmes, guessed amounts, unlabelled sponsored placements, or a
              listing marked verified because a model found it. Automated discovery
              produces leads for review, not public records.
            </p>
          </Callout>
        </div>
      </Section>

      <FinalCta />
    </>
  );
}
