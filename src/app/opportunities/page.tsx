import Link from "next/link";

import { FinalCta } from "@/components/home/final-cta";
import { CategoryGrid } from "@/components/opportunities/category-grid";
import { ButtonLink } from "@/components/ui/button-link";
import { Callout, EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { FUNDING_CATEGORIES, findFundingCategory } from "@/content/funding-categories";
import { listPublishedOpportunities } from "@/content/opportunities";
import { getPublicPage } from "@/content/pages";
import { pageMetadata } from "@/lib/seo";

const page = getPublicPage("/opportunities");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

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

function readCategory(value: string | string[] | undefined): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate) return undefined;
  return findFundingCategory(candidate)?.slug;
}

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const params = await searchParams;
  const categorySlug = readCategory(params.category);
  const category = categorySlug ? findFundingCategory(categorySlug) : undefined;
  const opportunities = listPublishedOpportunities(categorySlug);
  const total = listPublishedOpportunities().length;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Opportunities"
          title={category ? category.name : "Funding opportunities"}
          lead={
            category
              ? category.summary
              : "Every opportunity here is checked against the funder's own publication before it appears. Nothing is listed yet because the catalogue is not live."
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
            <span className="font-mono text-caravan-gold">{total}</span> verified
            opportunities published
            {category ? ` · showing ${category.name}` : ""}
          </p>
        </PageHeader>
      </div>

      <Section id="browse" eyebrow="Browse" title="Filter by category">
        <nav aria-label="Funding categories">
          <ul className="flex flex-wrap gap-2">
            <li>
              <Link
                href="/opportunities"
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
                    href={`/opportunities?category=${entry.slug}`}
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
          {opportunities.length === 0 ? (
            <EmptyState
              title={
                category
                  ? `No verified ${category.name.toLowerCase()} opportunities yet`
                  : "No verified opportunities published yet"
              }
              description={
                category
                  ? `${category.name} covers ${category.summary.toLowerCase()} The catalogue is not live, so there is nothing to show rather than a placeholder record.`
                  : "The opportunity catalogue ships after the verification workflow. Until a record has a named funder, an official source, a last-checked date and a human reviewer's sign-off, it will not appear here."
              }
              note="No sample opportunities, invented amounts or placeholder funder logos are used on this page."
              action={
                <ButtonLink href="/contact" variant="secondary" size="sm">
                  Ask about coverage
                </ButtonLink>
              }
            />
          ) : (
            <ul className="grid gap-4">
              {opportunities.map((opportunity) => (
                <li
                  key={opportunity.id}
                  className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6"
                >
                  <h3 className="text-lg font-semibold text-caravan-ink">
                    {opportunity.title}
                  </h3>
                  <p className="mt-1 text-sm text-caravan-muted">{opportunity.funder}</p>
                </li>
              ))}
            </ul>
          )}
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
          title="What the catalogue will cover"
          description="Categories are a vocabulary for funding types, not a claim that each one is already populated."
        >
          <CategoryGrid categories={FUNDING_CATEGORIES} />
        </Section>
      )}

      <Section id="record" eyebrow="Standards" title="What every listing will include">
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
