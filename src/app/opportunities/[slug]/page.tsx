import { cache } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { VerificationBadge } from '@/components/verification-badge';
import { StartApplicationPanel } from '@/components/workspace/start-panel';
import { formatAmountRange, formatDate } from '@/lib/money';
import { formatDeadlineWithZone } from '@/lib/datetime';
import { loadOpportunity } from '@/modules/opportunities/catalogue';
import {
  APPLICANT_TYPE_LABELS,
  ELIGIBILITY_KIND_LABELS,
  FUNDING_CERTAINTY_LABELS,
  FUNDING_MODEL_LABELS,
  GEOGRAPHIC_SCOPE_LABELS,
  fundingTypeLabel,
} from '@/modules/opportunities/labels';
import type { EligibilityRequirement } from '@/modules/opportunities/repository';
import type { EligibilityKind } from '@/server/db/schema/enums';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ slug: string }> };

const getOpportunity = cache(async (slug: string) => loadOpportunity(slug));

export async function generateMetadata({ params }: RouteParams): Promise<Metadata> {
  const { slug } = await params;
  const outcome = await getOpportunity(slug);

  if (outcome.status === 'not_found') {
    // Resolved before the response streams so the HTTP status is a real 404.
    notFound();
  }

  if (outcome.status !== 'ok') {
    return { title: 'Opportunity not available', robots: { index: false, follow: false } };
  }

  const { opportunity } = outcome;
  const description =
    opportunity.summary ??
    `${fundingTypeLabel(opportunity.fundingType)} opportunity listed on CARAVAN.`;
  const url = `/opportunities/${opportunity.slug}`;

  return {
    title: opportunity.title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      title: opportunity.title,
      description,
      url,
    },
  };
}

function factValue(value: string | null | undefined, fallback = 'Not stated'): string {
  return value && value.trim().length > 0 ? value : fallback;
}

function RequirementList({ requirements }: { requirements: EligibilityRequirement[] }) {
  return (
    <ul className="space-y-2">
      {requirements.map((requirement) => (
        <li key={requirement.id} className="rounded-sm border border-line bg-ink-900 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-cream">{requirement.label}</span>
            <Badge variant="muted">
              {ELIGIBILITY_KIND_LABELS[requirement.kind as EligibilityKind] ?? requirement.kind}
            </Badge>
            <Badge variant={requirement.isMandatory ? 'gold' : 'muted'}>
              {requirement.isMandatory ? 'Mandatory' : 'Preferred'}
            </Badge>
          </div>
          {requirement.description ? (
            <p className="mt-1.5 text-sm leading-relaxed text-muted">{requirement.description}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default async function OpportunityDetailPage({ params }: RouteParams) {
  const { slug } = await params;
  const outcome = await getOpportunity(slug);

  if (outcome.status === 'not_found') {
    notFound();
  }

  if (outcome.status !== 'ok') {
    return (
      <div className="container-page py-20">
        <div className="mx-auto max-w-xl rounded-sm border border-line bg-ink-900 p-8 text-center">
          <p className="mb-3 eyebrow">Catalogue unavailable</p>
          <h1 className="font-display text-2xl text-cream">
            {outcome.status === 'unconfigured'
              ? 'This environment has no database configured'
              : 'This opportunity could not be loaded'}
          </h1>
          <p className="mt-3 text-sm text-muted">
            {outcome.status === 'unconfigured'
              ? 'Opportunity details cannot be read without a database connection. No unverified fallback content is shown.'
              : 'Please try again shortly. CARAVAN never serves partial or unverified opportunity data.'}
          </p>
          <div className="mt-6 flex justify-center">
            <ButtonLink href="/opportunities" variant="secondary">
              Back to the catalogue
            </ButtonLink>
          </div>
        </div>
      </div>
    );
  }

  const { opportunity, requirements } = outcome;

  const amount = formatAmountRange({
    amountMin: opportunity.amountMin,
    amountMax: opportunity.amountMax,
    amountFixed: opportunity.amountFixed,
    currencyCode: opportunity.currencyCode,
    isEstimate: opportunity.amountIsEstimate,
  });

  const deadline = formatDeadlineWithZone(opportunity.closesAt, opportunity.deadlineTimezone);
  // The same instant in UTC, for readers cross-checking a notice in another zone.
  const utcDeadline = formatDeadlineWithZone(opportunity.closesAt, 'UTC');
  const documentRequirements = requirements.filter(
    (requirement) => requirement.kind === 'required_document',
  );
  const eligibilityRules = requirements.filter(
    (requirement) => requirement.kind !== 'required_document' && !requirement.isExclusion,
  );
  const exclusions = requirements.filter((requirement) => requirement.isExclusion);

  const fundingFacts: { label: string; value: string }[] = [
    { label: 'Funding type', value: fundingTypeLabel(opportunity.fundingType) },
    {
      label: 'Funding model',
      value: opportunity.fundingModel
        ? FUNDING_MODEL_LABELS[opportunity.fundingModel]
        : 'Not stated',
    },
    { label: 'Award', value: factValue(amount, 'Amount not published') },
    {
      label: 'Award certainty',
      value: `${FUNDING_CERTAINTY_LABELS[opportunity.fundingCertainty]}${
        opportunity.amountIsEstimate ? ' (indicative figure)' : ''
      }`,
    },
    ...(opportunity.equityPercent
      ? [{ label: 'Equity taken', value: `${Number(opportunity.equityPercent)}%` }]
      : []),
    ...(opportunity.loanInterestRatePercent
      ? [
          {
            label: 'Interest rate',
            value: `${Number(opportunity.loanInterestRatePercent)}%`,
          },
        ]
      : []),
    ...(opportunity.loanRepaymentTerms
      ? [{ label: 'Repayment terms', value: opportunity.loanRepaymentTerms }]
      : []),
    ...(opportunity.disbursementSchedule
      ? [{ label: 'Disbursement', value: opportunity.disbursementSchedule }]
      : []),
    ...(opportunity.programmeBudgetAmount
      ? [
          {
            label: 'Programme budget',
            value: `${opportunity.programmeBudgetCurrencyCode ?? ''} ${Number(
              opportunity.programmeBudgetAmount,
            ).toLocaleString('en-GB')}`.trim(),
          },
        ]
      : []),
    ...(opportunity.awardsAvailable !== null
      ? [
          {
            label: 'Awards available',
            value: opportunity.awardsAvailable.toLocaleString('en-GB'),
          },
        ]
      : []),
    ...(opportunity.fundingDurationMonths
      ? [{ label: 'Funding duration', value: `${opportunity.fundingDurationMonths} months` }]
      : []),
  ];

  const locationParts = [
    opportunity.countryName ?? GEOGRAPHIC_SCOPE_LABELS[opportunity.geographicScope],
    opportunity.regionName,
    GEOGRAPHIC_SCOPE_LABELS[opportunity.geographicScope],
  ].filter((part, index, all): part is string => Boolean(part) && all.indexOf(part) === index);

  const missingFacts = [
    !amount ? 'the award amount' : null,
    !opportunity.closesAt ? 'a closing date' : null,
    !opportunity.opensAt ? 'an opening date' : null,
    !opportunity.providerName ? 'the funding provider' : null,
    requirements.length === 0 ? 'structured eligibility requirements' : null,
    documentRequirements.length === 0 ? 'a list of required documents' : null,
  ].filter((entry): entry is string => entry !== null);

  return (
    <div className="container-page py-10 md:py-16">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link href="/opportunities" className="hover:text-gold-300">
          ← Opportunity catalogue
        </Link>
      </nav>

      <article className="mt-6 grid gap-10 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-10">
          <header className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="gold">{fundingTypeLabel(opportunity.fundingType)}</Badge>
              <VerificationBadge status={opportunity.verificationStatus} />
              {opportunity.amountIsEstimate || opportunity.fundingCertainty === 'estimated' ? (
                <Badge variant="warning">Amount is indicative</Badge>
              ) : null}
            </div>
            <h1 className="font-display text-3xl leading-tight text-cream md:text-4xl">
              {opportunity.title}
            </h1>
            {opportunity.summary ? (
              <p className="text-base leading-relaxed text-muted-strong">{opportunity.summary}</p>
            ) : null}
          </header>

          <section aria-labelledby="funding-heading" className="space-y-3">
            <h2 id="funding-heading" className="font-display text-2xl text-cream">
              Funding overview
            </h2>
            <dl className="grid gap-x-8 gap-y-3 rounded-sm border border-line bg-ink-900 p-5 sm:grid-cols-2">
              {fundingFacts.map((fact) => (
                <div key={fact.label} className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-muted">{fact.label}</dt>
                  <dd className="text-right text-sm text-cream">{fact.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          {opportunity.description ? (
            <section aria-labelledby="about-heading" className="space-y-3">
              <h2 id="about-heading" className="font-display text-2xl text-cream">
                About this opportunity
              </h2>
              <div className="space-y-3 text-sm leading-relaxed text-muted-strong">
                {opportunity.description.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            </section>
          ) : null}

          <section aria-labelledby="eligibility-heading" className="space-y-4">
            <h2 id="eligibility-heading" className="font-display text-2xl text-cream">
              Eligibility
            </h2>

            {opportunity.eligibilitySummary ? (
              <p className="text-sm leading-relaxed text-muted-strong">
                {opportunity.eligibilitySummary}
              </p>
            ) : null}

            {opportunity.applicantTypes.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                  Eligible applicants
                </h3>
                <ul className="flex flex-wrap gap-2">
                  {opportunity.applicantTypes.map((type) => (
                    <li key={type}>
                      <Badge variant="muted">{APPLICANT_TYPE_LABELS[type]}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                Eligible locations
              </h3>
              <p className="text-sm text-cream">
                {locationParts.length > 0 ? locationParts.join(' · ') : 'Not stated'}
              </p>
            </div>

            {eligibilityRules.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                  Requirements
                </h3>
                <RequirementList requirements={eligibilityRules} />
              </div>
            ) : (
              <p className="text-sm text-muted">
                No structured eligibility requirements have been recorded for this listing. Read the
                official source before applying.
              </p>
            )}

            {exclusions.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                  Who cannot apply
                </h3>
                <ul className="space-y-2">
                  {exclusions.map((requirement) => (
                    <li
                      key={requirement.id}
                      className="rounded-sm border border-red-900/60 bg-red-500/5 px-4 py-3"
                    >
                      <span className="text-sm font-medium text-cream">{requirement.label}</span>
                      {requirement.description ? (
                        <p className="mt-1.5 text-sm text-muted">{requirement.description}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {documentRequirements.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                  Required documents
                </h3>
                <ul className="space-y-2">
                  {documentRequirements.map((requirement) => (
                    <li
                      key={requirement.id}
                      className="rounded-sm border border-line bg-ink-900 px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-cream">{requirement.label}</span>
                        <Badge variant={requirement.isMandatory ? 'gold' : 'muted'}>
                          {requirement.isMandatory ? 'Mandatory' : 'Preferred'}
                        </Badge>
                      </div>
                      {requirement.description ? (
                        <p className="mt-1.5 text-sm text-muted">{requirement.description}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {missingFacts.length > 0 ? (
            <section
              aria-labelledby="unknown-heading"
              className="rounded-sm border border-line bg-ink-900 p-5"
            >
              <h2 id="unknown-heading" className="font-display text-xl text-cream">
                Not stated in this record
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                CARAVAN only shows what a reviewer confirmed. This listing does not state:{' '}
                {missingFacts.join(', ')}. Treat those details as unknown and confirm them on the
                official page.
              </p>
            </section>
          ) : null}
        </div>

        <aside className="space-y-6">
          <div className="rounded-sm border border-line bg-ink-900 p-5">
            <h2 className="mb-4 eyebrow">Key facts</h2>
            <dl className="space-y-3 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">Deadline</dt>
                <dd className="text-right text-cream">
                  {deadline ? deadline.date : 'Rolling / not stated'}
                </dd>
              </div>
              {deadline ? (
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted">Provider timezone</dt>
                  <dd className="text-right text-cream">{deadline.zone}</dd>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">Opens</dt>
                <dd className="text-right text-cream">
                  {formatDate(opportunity.opensAt) ?? 'Not stated'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">Award</dt>
                <dd className="text-right text-cream">{amount ?? 'Not published'}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">Geography</dt>
                <dd className="text-right text-cream">
                  {opportunity.countryName ?? GEOGRAPHIC_SCOPE_LABELS[opportunity.geographicScope]}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">Category</dt>
                <dd className="text-right text-cream">
                  {opportunity.categoryName ?? 'Uncategorised'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted">Last verified</dt>
                <dd className="text-right text-cream">
                  {formatDate(opportunity.lastVerifiedAt) ?? 'Not recorded'}
                </dd>
              </div>
            </dl>
            <div className="mt-5 border-t border-line pt-5">
              <ButtonLink href={opportunity.officialUrl} external className="w-full">
                Open official application page
              </ButtonLink>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Opens the provider&apos;s own website in a new tab. CARAVAN does not submit
                applications and does not process payments.
              </p>
            </div>
            <div className="mt-5 border-t border-line pt-5">
              <h2 className="mb-3 eyebrow">Prepare in your workspace</h2>
              <StartApplicationPanel slug={opportunity.slug} />
            </div>
          </div>

          <div className="rounded-sm border border-line bg-ink-900 p-5">
            <h2 className="mb-3 eyebrow">Funding provider</h2>
            <p className="text-base text-cream">
              {opportunity.providerName ?? 'Provider not recorded'}
            </p>
            {opportunity.providerType ? (
              <p className="mt-1 text-xs tracking-wide text-muted uppercase">
                {opportunity.providerType.replace(/_/g, ' ')}
              </p>
            ) : null}
            {opportunity.providerDescription ? (
              <p className="mt-3 text-sm leading-relaxed text-muted-strong">
                {opportunity.providerDescription}
              </p>
            ) : null}
            {opportunity.providerWebsiteUrl ? (
              <p className="mt-3 text-xs">
                <a
                  href={opportunity.providerWebsiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gold-300 underline decoration-gold-600 underline-offset-2 hover:text-gold-200"
                >
                  Provider website
                </a>
              </p>
            ) : null}
          </div>

          <div className="rounded-sm border border-line bg-ink-900 p-5">
            <h2 className="mb-3 eyebrow">Source and verification</h2>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-muted">Source</dt>
                <dd className="text-cream">
                  {opportunity.sourceName ?? 'Source name not recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Last verified</dt>
                <dd className="text-cream">
                  {formatDate(opportunity.lastVerifiedAt) ?? 'Not recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Same deadline in UTC</dt>
                <dd className="text-cream">{utcDeadline?.date ?? 'Rolling / not stated'}</dd>
              </div>
            </dl>
            {opportunity.sourceUrl ? (
              <p className="mt-3 text-xs">
                <a
                  href={opportunity.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gold-300 underline decoration-gold-600 underline-offset-2 hover:text-gold-200"
                >
                  View the source record
                </a>
              </p>
            ) : null}
            <p className="mt-4 border-t border-line pt-4 text-xs leading-relaxed text-muted">
              CARAVAN lists opportunities for discovery. Funding is never guaranteed, and details
              can change. Always confirm eligibility, amounts and deadlines on the official page
              before applying. CARAVAN does not submit applications and does not process payments.
            </p>
          </div>
        </aside>
      </article>
    </div>
  );
}
