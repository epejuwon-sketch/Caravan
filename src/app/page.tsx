import Link from "next/link";

import { FinalCta } from "@/components/home/final-cta";
import { Hero } from "@/components/home/hero";
import { HowItWorksSteps } from "@/components/home/how-it-works-steps";
import { PathwayGrid } from "@/components/home/pathway-grid";
import { TrustSection } from "@/components/home/trust-section";
import { CategoryGrid } from "@/components/opportunities/category-grid";
import { ButtonLink } from "@/components/ui/button-link";
import { FaqList } from "@/components/ui/faq-list";
import { Card, Section } from "@/components/ui/section";
import { APPLICANT_TYPES } from "@/content/applicant-types";
import { HOME_FAQS } from "@/content/faqs";
import { FUNDING_CATEGORIES } from "@/content/funding-categories";
import { getPublicPage } from "@/content/pages";
import { pageMetadata } from "@/lib/seo";

const page = getPublicPage("/");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

const VALUE_POINTS = [
  {
    title: "Source-backed, not scraped claims",
    body: "Every record names the funder, links to the official programme page and shows when it was last checked. If the source cannot be confirmed, the record does not publish.",
  },
  {
    title: "Eligibility explained, not guessed",
    body: "Matching is designed as deterministic rules: geography, applicant type, sector, size and documents. Each pass or fail will state the reason behind it.",
  },
  {
    title: "Documents treated as private",
    body: "Applicant documents are designed for private, tenant-scoped storage with malware screening. No public bucket, no cross-account access, no silent sharing.",
  },
] as const;

const GEOGRAPHY = [
  {
    title: "Nigeria",
    status: "Initial market",
    body: "Nigerian opportunities are the first priority. Coverage will grow deliberately, category by category, rather than claiming nationwide completeness.",
  },
  {
    title: "Abuja and Lagos",
    status: "Priority cities",
    body: "The two largest funding and policy centres anchor the first Nigerian coverage. Opportunities open to other states are included when the funder says so.",
  },
  {
    title: "United Kingdom",
    status: "Planned, not live",
    body: "The UK is the planned first international market. No UK opportunities are listed and no launch date is claimed.",
  },
] as const;

export default function HomePage() {
  return (
    <>
      <Hero />

      <Section
        id="value"
        eyebrow="Why CARAVAN"
        title="A funding platform judged by what it refuses to publish"
        description="Anyone can list grants. CARAVAN is built around the harder part: knowing which records are real, current and relevant to you."
      >
        <ul className="grid gap-4 md:grid-cols-3">
          {VALUE_POINTS.map((point) => (
            <Card key={point.title} as="li">
              <h3 className="text-base font-semibold text-caravan-ink">{point.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
                {point.body}
              </p>
            </Card>
          ))}
        </ul>
      </Section>

      <Section
        id="who-we-serve"
        eyebrow="Who it serves"
        title="One platform, different funding realities"
        description="A student applying for a fellowship and a hospital procuring equipment need different evidence, documents and timelines. Each pathway explains what CARAVAN intends to do for that applicant type."
      >
        <PathwayGrid limit={6} />
        <p className="mt-6 text-sm">
          <Link
            href="/who-we-serve"
            className="font-semibold text-caravan-gold no-underline hover:text-caravan-gold-bright"
          >
            See all {APPLICANT_TYPES.length} pathways
          </Link>
        </p>
      </Section>

      <Section
        id="categories"
        eyebrow="What you can find"
        title="Funding categories, described honestly"
        description="Categories describe the kind of support a programme offers. They are not listings: no opportunity appears here until it is verified."
      >
        <CategoryGrid categories={FUNDING_CATEGORIES} />
      </Section>

      <Section
        id="how-it-works"
        eyebrow="How it works"
        title="Seven steps, and which ones exist today"
        description="The journey is deliberately staged. Each step is labelled available or planned so nobody mistakes a plan for a working service."
      >
        <HowItWorksSteps />
        <p className="mt-6 text-sm">
          <Link
            href="/how-it-works"
            className="font-semibold text-caravan-gold no-underline hover:text-caravan-gold-bright"
          >
            Read the full explanation
          </Link>
        </p>
      </Section>

      <Section
        id="verification"
        eyebrow="Trust"
        title="What verification actually means"
        description="A verified listing is a claim CARAVAN can defend. This is how a record earns that status, and what happens when the source changes."
      >
        <TrustSection />
      </Section>

      <Section
        id="pathways"
        eyebrow="Two ways in"
        title="Individuals and organisations"
        description="The platform serves both, with different questions and different evidence."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <h3 className="text-lg font-semibold text-caravan-ink">For individuals</h3>
            <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
              Grants, fellowships, competitions and study support where the applicant is a
              person rather than an institution. Eligibility usually turns on nationality,
              location, experience and the quality of a proposal.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <ButtonLink href="/for-individuals" variant="secondary" size="sm">
                Individual pathway
              </ButtonLink>
              <ButtonLink href="/for-startups" variant="secondary" size="sm">
                Founders and startups
              </ButtonLink>
            </div>
          </Card>

          <Card>
            <h3 className="text-lg font-semibold text-caravan-ink">For organisations</h3>
            <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
              Programmes for registered businesses, nonprofits, hospitals, schools and
              larger institutions, where eligibility turns on registration, governance,
              audited accounts and delivery capacity.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <ButtonLink href="/for-organisations" variant="secondary" size="sm">
                Organisation pathway
              </ButtonLink>
              <ButtonLink href="/for-ngos" variant="secondary" size="sm">
                NGOs and charities
              </ButtonLink>
            </div>
          </Card>
        </div>
      </Section>

      <Section
        id="geography"
        eyebrow="Geography"
        title="Nigeria first, by design"
        description="Coverage is a claim that must be earned. CARAVAN starts where it can verify sources properly, and says plainly where it does not operate yet."
      >
        <ul className="grid gap-4 md:grid-cols-3">
          {GEOGRAPHY.map((region) => (
            <Card key={region.title} as="li">
              <p className="text-xs tracking-[0.14em] text-caravan-gold uppercase">
                {region.status}
              </p>
              <h3 className="mt-2 text-base font-semibold text-caravan-ink">
                {region.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-caravan-muted">
                {region.body}
              </p>
            </Card>
          ))}
        </ul>
        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-caravan-muted">
          Country and currency presentation is configurable so that a future market can be
          added without rewriting the platform. Naira-first presentation is the default
          for Nigerian content; sterling support is anticipated for the UK and is not
          live.
        </p>
      </Section>

      <Section
        id="faq"
        eyebrow="Questions"
        title="Direct answers"
        description="If a question is missing, the contact form is the right place to ask it."
      >
        <FaqList items={HOME_FAQS} idPrefix="home" />
      </Section>

      <FinalCta />
    </>
  );
}
