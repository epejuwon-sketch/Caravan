import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { StartApplicationButton } from "@/components/applications/start-application-button";
import { FinalCta } from "@/components/home/final-cta";
import { ButtonLink } from "@/components/ui/button-link";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { findFundingCategory } from "@/content/funding-categories";
import { logger } from "@/lib/logger";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { listPublishedCriteria } from "@/modules/database/repositories/eligibility";
import { listCountries } from "@/modules/database/repositories/geography";
import { listApplicantTypes } from "@/modules/database/repositories/reference";
import type { EligibilityCriterion } from "@/modules/database/schema";
import {
  computeAvailability,
  formatDate,
  formatFunding,
  isPresent,
} from "@/modules/opportunities/availability";
import type { PublishedOpportunityDetail } from "@/modules/database/repositories/opportunities";
import { getPublicOpportunity } from "@/modules/opportunities/service";

export const dynamic = "force-dynamic";

interface RouteParams {
  readonly params: Promise<{ slug: string }>;
}

interface Lookups {
  readonly countries: ReadonlyMap<string, string>;
  readonly applicants: ReadonlyMap<string, string>;
}

function humanise(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function describeCriterion(criterion: EligibilityCriterion, lookups: Lookups): string {
  if (criterion.label) return criterion.label;

  switch (criterion.criterionType) {
    case "applicant_type":
      return criterion.applicantTypeSlug
        ? (lookups.applicants.get(criterion.applicantTypeSlug) ??
            humanise(criterion.applicantTypeSlug))
        : "A stated applicant type";
    case "country":
      return criterion.countryCode
        ? (lookups.countries.get(criterion.countryCode) ?? criterion.countryCode)
        : "A stated country";
    case "region":
      return "Applicants in a specified region";
    case "city":
      return "Applicants in a specified city";
    case "organisation_type":
      return criterion.organisationTypeSlug
        ? humanise(criterion.organisationTypeSlug)
        : "A stated organisation type";
    case "business_stage":
      return criterion.businessStageSlug
        ? `${humanise(criterion.businessStageSlug)} stage`
        : "A stated business stage";
    case "sector":
      return criterion.sectorSlug
        ? `${humanise(criterion.sectorSlug)} sector`
        : "A stated sector";
    case "organisation_size":
      return criterion.organisationSize
        ? `Organisation size: ${humanise(criterion.organisationSize)}`
        : "A stated organisation size";
    case "organisation_age": {
      const min = criterion.minOrganisationAgeMonths;
      const max = criterion.maxOrganisationAgeMonths;
      if (isPresent(min) && isPresent(max))
        return `Organisation age between ${min} and ${max} months`;
      if (isPresent(min)) return `Organisation at least ${min} months old`;
      if (isPresent(max)) return `Organisation no older than ${max} months`;
      return "A stated organisation age";
    }
    case "custom":
      return criterion.details ?? "An additional requirement";
    default:
      return "An eligibility rule";
  }
}

function requirementLabel(requirement: EligibilityCriterion["requirement"]): string {
  switch (requirement) {
    case "required":
      return "Required";
    case "preferred":
      return "Preferred";
    case "excluded":
      return "Not eligible";
    default:
      return "Unclear";
  }
}

async function loadOpportunity(slug: string): Promise<{
  detail: PublishedOpportunityDetail | undefined;
  lookups: Lookups;
  criteria: EligibilityCriterion[];
  failed: boolean;
}> {
  try {
    const db = getDatabase();
    const [detail, countries, applicants] = await Promise.all([
      getPublicOpportunity(db, slug),
      listCountries(db),
      listApplicantTypes(db),
    ]);

    if (!detail) {
      return {
        detail: undefined,
        lookups: { countries: new Map(), applicants: new Map() },
        criteria: [],
        failed: false,
      };
    }

    const criteria = await listPublishedCriteria(db, detail.id);

    return {
      detail,
      lookups: {
        countries: new Map(countries.map((entry) => [entry.code, entry.name])),
        applicants: new Map(applicants.map((entry) => [entry.slug, entry.name])),
      },
      criteria,
      failed: false,
    };
  } catch (error) {
    logger.error("Opportunity detail query failed.", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return {
      detail: undefined,
      lookups: { countries: new Map(), applicants: new Map() },
      criteria: [],
      failed: true,
    };
  }
}

export async function generateMetadata({ params }: RouteParams): Promise<Metadata> {
  const { slug } = await params;
  const { detail } = await loadOpportunity(slug);

  if (!detail) {
    return pageMetadata({
      title: "Opportunity",
      description:
        "A verified funding opportunity listed by CARAVAN with its official source and last-checked date.",
      path: `/opportunities/${slug}`,
      noindex: true,
    });
  }

  return pageMetadata({
    title: `${detail.title} — ${detail.provider.name}`,
    description: detail.summary,
    path: `/opportunities/${detail.slug}`,
  });
}

export default async function OpportunityPage({ params }: RouteParams) {
  const { slug } = await params;
  const { detail, lookups, criteria, failed } = await loadOpportunity(slug);

  if (failed) {
    return (
      <>
        <div className="mx-auto w-full max-w-6xl px-6">
          <PageHeader
            eyebrow="Opportunity"
            title="This listing cannot be loaded right now"
            lead="CARAVAN could not read this opportunity from the catalogue. Nothing has been substituted in its place."
            crumbs={[
              { href: "/", label: "Home" },
              { href: "/opportunities", label: "Opportunities" },
              { href: `/opportunities/${slug}`, label: "Unavailable" },
            ]}
          />
        </div>
        <Section eyebrow="Next step" title="Try again shortly">
          <Callout tone="warning" title="Catalogue temporarily unavailable">
            <p>
              The catalogue database did not answer. Please try again, or{" "}
              <Link href="/contact" className="text-caravan-gold">
                contact CARAVAN
              </Link>{" "}
              if the problem continues.
            </p>
          </Callout>
        </Section>
        <FinalCta />
      </>
    );
  }

  if (!detail) notFound();

  const actor = await getActor();

  const availability = computeAvailability({
    status: detail.status,
    opensAt: detail.opensAt,
    closesAt: detail.closesAt,
    rollingDeadline: detail.rollingDeadline,
    lastSourceCheckedAt: detail.lastSourceCheckedAt,
    deadlineTimezone: detail.deadlineTimezone,
  });

  const categoryNames = detail.categorySlugs.map(
    (slugEntry) => findFundingCategory(slugEntry)?.name ?? humanise(slugEntry),
  );
  const countryNames = detail.countryCodes.map(
    (code) => lookups.countries.get(code) ?? code,
  );
  const beneficiaryNames = detail.beneficiaryTypeSlugs.map(
    (slugEntry) => lookups.applicants.get(slugEntry) ?? humanise(slugEntry),
  );
  const documentNames = detail.requiredDocumentSlugs.map(humanise);
  const documentRequirements =
    detail.documentRequirements.length > 0
      ? detail.documentRequirements.map((requirement) => ({
          key: `${requirement.categorySlug}:${requirement.applicantTypeSlug ?? "all"}`,
          label: requirement.label ?? humanise(requirement.categorySlug),
          description: requirement.description,
          mandatory: requirement.mandatory,
          applicant: requirement.applicantTypeSlug
            ? (lookups.applicants.get(requirement.applicantTypeSlug) ??
              humanise(requirement.applicantTypeSlug))
            : null,
          formats:
            requirement.acceptedFormats.length > 0
              ? requirement.acceptedFormats.join(", ").toUpperCase()
              : null,
          checked: requirement.requiresVerification,
        }))
      : [];
  const paragraphs = detail.description
    .split(/\n{2,}/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow={detail.provider.name}
          title={detail.title}
          lead={detail.summary}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/opportunities", label: "Opportunities" },
            { href: `/opportunities/${detail.slug}`, label: detail.title },
          ]}
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full border border-caravan-gold/50 bg-caravan-gold/10 px-3 py-1 text-caravan-gold-bright">
              {availability.label}
            </span>
            <span className="rounded-full border border-caravan-line px-3 py-1 text-caravan-muted">
              {humanise(detail.opportunityType)}
            </span>
            {detail.fundingStructure &&
            humanise(detail.fundingStructure) !== humanise(detail.opportunityType) ? (
              <span className="rounded-full border border-caravan-line px-3 py-1 text-caravan-muted">
                {humanise(detail.fundingStructure)}
              </span>
            ) : null}
          </div>
        </PageHeader>
      </div>

      <Section id="facts" eyebrow="At a glance" title="Key facts">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">
              Funding
            </dt>
            <dd className="mt-1 text-lg font-medium text-caravan-gold-bright">
              {formatFunding({
                fundingMinMinor: detail.fundingMinMinor,
                fundingMaxMinor: detail.fundingMaxMinor,
                fixedAwardMinor: detail.fixedAwardMinor,
                currencyCode: detail.currencyCode,
              })}
              {detail.fundingStatements.length > 0 ? (
                <ul className="mt-3 space-y-2 text-xs leading-relaxed text-caravan-muted">
                  {detail.fundingStatements.map((statement, index) => (
                    <li key={`${statement.kind}-${statement.amountMinor}-${index}`}>
                      {statement.tierLabel ? (
                        <span className="text-caravan-ink">{statement.tierLabel}: </span>
                      ) : null}
                      <span className="text-caravan-ink">
                        {formatFunding({
                          fundingMinMinor: null,
                          fundingMaxMinor: null,
                          fixedAwardMinor: statement.amountMinor,
                          currencyCode: statement.currencyCode,
                        })}
                      </span>{" "}
                      {statement.kind === "per_beneficiary"
                        ? "per beneficiary"
                        : statement.kind === "programme_pool"
                          ? "total programme pool"
                          : statement.kind === "maximum"
                            ? "maximum"
                            : statement.kind === "minimum"
                              ? "minimum"
                              : ""}
                      {statement.qualifier
                        ? ` (${statement.qualifier.replaceAll("_", " ")})`
                        : ""}
                      <span className="mt-1 block italic">
                        “{statement.sourceWording}”
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">Funder</dt>
            <dd className="mt-1 text-caravan-ink">{detail.provider.name}</dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">
              Availability
            </dt>
            <dd className="mt-1 text-caravan-ink">{availability.detail}</dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">Opens</dt>
            <dd className="mt-1 text-caravan-ink">
              {detail.opensAt
                ? formatDate(detail.opensAt, detail.deadlineTimezone)
                : "Not stated"}
            </dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">Closes</dt>
            <dd className="mt-1 text-caravan-ink">
              {detail.rollingDeadline
                ? "Rolling"
                : detail.closesAt
                  ? formatDate(detail.closesAt, detail.deadlineTimezone)
                  : "Not stated"}
            </dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">Where</dt>
            <dd className="mt-1 text-caravan-ink">
              {countryNames.length > 0
                ? countryNames.join(", ")
                : humanise(detail.geographicScope)}
            </dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">
              Who it is for
            </dt>
            <dd className="mt-1 text-caravan-ink">
              {beneficiaryNames.length > 0 ? beneficiaryNames.join(", ") : "Not stated"}
            </dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">
              Categories
            </dt>
            <dd className="mt-1 text-caravan-ink">
              {categoryNames.length > 0 ? categoryNames.join(", ") : "Not stated"}
            </dd>
          </Card>
          <Card>
            <dt className="text-xs tracking-wide text-caravan-muted uppercase">
              Source last checked
            </dt>
            <dd className="mt-1 text-caravan-ink">
              {detail.lastSourceCheckedAt
                ? formatDate(detail.lastSourceCheckedAt)
                : "No check recorded"}
            </dd>
          </Card>
        </dl>
      </Section>

      <Section id="about" eyebrow="Programme" title="About this opportunity">
        <div className="max-w-3xl space-y-4 text-sm leading-relaxed text-caravan-muted">
          {paragraphs.map((paragraph) => (
            <p key={paragraph.slice(0, 40)}>{paragraph}</p>
          ))}
        </div>
      </Section>

      {criteria.length > 0 ? (
        <Section id="eligibility" eyebrow="Eligibility" title="Who can apply">
          <ul className="grid max-w-3xl gap-3">
            {criteria.map((criterion) => (
              <li key={criterion.id} className="text-sm text-caravan-muted">
                <span className="mr-2 rounded-full border border-caravan-line px-2 py-0.5 text-xs text-caravan-ink">
                  {requirementLabel(criterion.requirement)}
                </span>
                {describeCriterion(criterion, lookups)}
                {criterion.details && criterion.label ? (
                  <span className="mt-1 block">{criterion.details}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {documentNames.length > 0 || detail.applicationInstructions ? (
        <Section id="requirements" eyebrow="Requirements" title="What you will need">
          {documentRequirements.length > 0 ? (
            <>
              <h3 className="text-base font-semibold text-caravan-ink">
                Required documents
              </h3>
              <ul className="mt-3 space-y-3 text-sm text-caravan-muted">
                {documentRequirements.map((requirement) => (
                  <li key={requirement.key}>
                    <p className="text-caravan-ink">
                      {requirement.label}
                      {requirement.mandatory ? "" : " (optional)"}
                    </p>
                    {requirement.description ? <p>{requirement.description}</p> : null}
                    <p className="text-xs text-caravan-muted">
                      {[
                        requirement.applicant ? `For ${requirement.applicant}` : null,
                        requirement.formats ? `Accepted: ${requirement.formats}` : null,
                        requirement.checked
                          ? "A person checks this document before it counts as ready."
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          ) : documentNames.length > 0 ? (
            <>
              <h3 className="text-base font-semibold text-caravan-ink">
                Required documents
              </h3>
              <ul className="mt-2 grid gap-1 text-sm text-caravan-muted sm:grid-cols-2">
                {documentNames.map((document) => (
                  <li key={document}>{document}</li>
                ))}
              </ul>
            </>
          ) : null}
          {detail.applicationInstructions ? (
            <div className="mt-6 max-w-3xl space-y-3 text-sm leading-relaxed text-caravan-muted">
              <h3 className="text-base font-semibold text-caravan-ink">How to apply</h3>
              {detail.applicationInstructions
                .split(/\n{2,}/)
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0)
                .map((paragraph) => (
                  <p key={paragraph.slice(0, 40)}>{paragraph}</p>
                ))}
            </div>
          ) : null}
        </Section>
      ) : null}

      <Section id="apply" eyebrow="Apply" title="Apply through the funder">
        <div className="max-w-3xl space-y-4 text-sm leading-relaxed text-caravan-muted">
          <p>{availability.detail}</p>
          <div className="flex flex-wrap gap-3">
            {availability.acceptsApplications && detail.applicationUrl ? (
              <ButtonLink
                href={detail.applicationUrl}
                variant="primary"
                size="sm"
                target="_blank"
                rel="noreferrer noopener nofollow"
              >
                Open the application page
              </ButtonLink>
            ) : null}
            {detail.informationUrl ? (
              <ButtonLink
                href={detail.informationUrl}
                variant="secondary"
                size="sm"
                target="_blank"
                rel="noreferrer noopener nofollow"
              >
                Read the official information
              </ButtonLink>
            ) : null}
            {detail.provider.websiteUrl ? (
              <ButtonLink
                href={detail.provider.websiteUrl}
                variant="secondary"
                size="sm"
                target="_blank"
                rel="noreferrer noopener nofollow"
              >
                Visit {detail.provider.name}
              </ButtonLink>
            ) : null}
            <ButtonLink
              href={`/readiness?opportunity=${detail.id}`}
              variant="secondary"
              size="sm"
            >
              Check your eligibility and readiness
            </ButtonLink>
            <StartApplicationButton
              opportunityId={detail.id}
              opportunitySlug={detail.slug}
              signedIn={actor !== null}
              closed={!availability.acceptsApplications}
            />
          </div>
          <Callout tone="info" title="CARAVAN is not the funder">
            <p>
              Applications are made to the funder, never to CARAVAN. Always confirm the
              deadline, amount and requirements on the official source before you apply.
            </p>
          </Callout>
        </div>
      </Section>

      {detail.sources.length > 0 ? (
        <Section id="sources" eyebrow="Evidence" title="Where this comes from">
          <ul className="grid max-w-3xl gap-3 text-sm text-caravan-muted">
            {detail.sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  rel="noreferrer noopener nofollow"
                  target="_blank"
                  className="text-caravan-gold no-underline hover:text-caravan-gold-bright"
                >
                  {source.title}
                </a>
                <span className="ml-2 text-xs text-caravan-muted">
                  {humanise(source.sourceType)} · checked{" "}
                  {formatDate(source.lastCheckedAt)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <FinalCta />
    </>
  );
}
