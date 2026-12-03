import Link from "next/link";

import { FinalCta } from "@/components/home/final-cta";
import { ButtonLink } from "@/components/ui/button-link";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import type { ApplicantType } from "@/content/applicant-types";
import { findFundingCategory } from "@/content/funding-categories";
import { pageMetadata } from "@/lib/seo";

export function applicantMetadata(applicant: ApplicantType) {
  return pageMetadata({
    title: applicant.title,
    description: applicant.summary,
    path: applicant.route,
  });
}

export function ApplicantPathway({ applicant }: { readonly applicant: ApplicantType }) {
  const categories = applicant.categories
    .map((slug) => findFundingCategory(slug))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow={applicant.eyebrow}
          title={applicant.title}
          lead={applicant.summary}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/who-we-serve", label: "Who we serve" },
            { href: applicant.route, label: applicant.navLabel },
          ]}
        >
          <div className="flex flex-wrap gap-3">
            <ButtonLink href="/opportunities" size="sm">
              Explore opportunities
            </ButtonLink>
            <ButtonLink href="/who-we-serve" variant="secondary" size="sm">
              Compare pathways
            </ButtonLink>
          </div>
        </PageHeader>
      </div>

      <Section
        id="needs"
        eyebrow="Funding needs"
        title="What this pathway is usually looking for"
      >
        <ul className="grid gap-3 sm:grid-cols-2">
          {applicant.needs.map((need) => (
            <li
              key={need}
              className="flex items-start gap-3 border-b border-caravan-line pb-3 text-sm leading-relaxed text-caravan-muted"
            >
              <span
                aria-hidden="true"
                className="mt-2 size-1.5 shrink-0 rounded-full bg-caravan-gold"
              />
              {need}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="experience"
        eyebrow="The CARAVAN experience"
        title="What the platform is being built to do"
        description="Written in the present tense where it exists, and the future tense where it does not."
      >
        <ul className="grid gap-4 sm:grid-cols-2">
          {applicant.caravansRole.map((item) => (
            <Card key={item} as="li">
              <p className="text-sm leading-relaxed text-caravan-muted">{item}</p>
            </Card>
          ))}
        </ul>
      </Section>

      <Section
        id="categories"
        eyebrow="Relevant categories"
        title="Where opportunities for this group appear"
      >
        <ul className="flex flex-wrap gap-2">
          {categories.map((category) => (
            <li key={category.slug}>
              <Link
                href={`/opportunities?category=${category.slug}`}
                className="inline-block rounded-full border border-caravan-line px-4 py-2 text-sm text-caravan-muted no-underline transition-colors hover:border-caravan-gold/50 hover:text-caravan-ink"
              >
                {category.name}
              </Link>
            </li>
          ))}
        </ul>

        <div className="mt-8 max-w-3xl">
          <Callout tone="warning" title="Eligibility is decided by the funder">
            <p>{applicant.caveat}</p>
          </Callout>
        </div>
      </Section>

      <FinalCta />
    </>
  );
}
