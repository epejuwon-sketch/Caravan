import { cache } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { VerificationBadge } from '@/components/verification-badge';
import { formatAmountRange, formatDate, formatDeadline } from '@/lib/money';
import { loadOpportunity } from '@/modules/opportunities/catalogue';
import {
  APPLICANT_TYPE_LABELS,
  FUNDING_MODEL_LABELS,
  GEOGRAPHIC_SCOPE_LABELS,
  fundingTypeLabel,
} from '@/modules/opportunities/labels';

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
    return { title: 'Opportunity not available' };
  }

  const { opportunity } = outcome;
  return {
    title: opportunity.title,
    description:
      opportunity.summary ??
      `${fundingTypeLabel(opportunity.fundingType)} opportunity listed on CARAVAN.`,
  };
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

  const optionalFacts = [
    opportunity.fundingModel
      ? { label: 'Funding model', value: FUNDING_MODEL_LABELS[opportunity.fundingModel] }
      : null,
    opportunity.equityPercent
      ? { label: 'Equity', value: `${Number(opportunity.equityPercent)}%` }
      : null,
    opportunity.loanInterestRatePercent
      ? { label: 'Interest rate', value: `${Number(opportunity.loanInterestRatePercent)}%` }
      : null,
    opportunity.awardsAvailable !== null
      ? { label: 'Awards available', value: opportunity.awardsAvailable.toLocaleString('en-GB') }
      : null,
    opportunity.fundingDurationMonths
      ? { label: 'Duration', value: `${opportunity.fundingDurationMonths} months` }
      : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);

  const facts = [
    { label: 'Funding type', value: fundingTypeLabel(opportunity.fundingType) },
    { label: 'Provider', value: opportunity.providerName ?? 'Not recorded' },
    { label: 'Funding amount', value: amount ?? 'Not published' },
    { label: 'Deadline', value: formatDeadline(opportunity.closesAt) ?? 'Rolling / not stated' },
    { label: 'Opens', value: formatDate(opportunity.opensAt) ?? 'Not stated' },
    {
      label: 'Geography',
      value: opportunity.countryName ?? GEOGRAPHIC_SCOPE_LABELS[opportunity.geographicScope],
    },
    { label: 'Category', value: opportunity.categoryName ?? 'Uncategorised' },
    { label: 'Last verified', value: formatDate(opportunity.lastVerifiedAt) ?? 'Not recorded' },
    ...optionalFacts,
  ];

  return (
    <div className="container-page py-12 md:py-16">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link href="/opportunities" className="hover:text-gold-300">
          ← Opportunity catalogue
        </Link>
      </nav>

      <article className="mt-6 grid gap-10 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-8">
          <header className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="gold">{fundingTypeLabel(opportunity.fundingType)}</Badge>
              <VerificationBadge status={opportunity.verificationStatus} />
              {opportunity.amountIsEstimate || opportunity.fundingCertainty === 'estimated' ? (
                <Badge variant="muted">Amount is indicative</Badge>
              ) : null}
            </div>
            <h1 className="font-display text-3xl leading-tight text-cream md:text-4xl">
              {opportunity.title}
            </h1>
            {opportunity.summary ? (
              <p className="text-base leading-relaxed text-muted-strong">{opportunity.summary}</p>
            ) : null}
          </header>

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

          <section aria-labelledby="eligibility-heading" className="space-y-3">
            <h2 id="eligibility-heading" className="font-display text-2xl text-cream">
              Eligibility
            </h2>
            {opportunity.eligibilitySummary ? (
              <p className="text-sm leading-relaxed text-muted-strong">
                {opportunity.eligibilitySummary}
              </p>
            ) : null}

            {requirements.length > 0 ? (
              <ul className="space-y-2">
                {requirements.map((requirement) => (
                  <li
                    key={requirement.id}
                    className="rounded-sm border border-line bg-ink-900 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-cream">{requirement.label}</span>
                      <Badge
                        variant={
                          requirement.isExclusion
                            ? 'danger'
                            : requirement.isMandatory
                              ? 'gold'
                              : 'muted'
                        }
                      >
                        {requirement.isExclusion
                          ? 'Exclusion'
                          : requirement.isMandatory
                            ? 'Mandatory'
                            : 'Preferred'}
                      </Badge>
                    </div>
                    {requirement.description ? (
                      <p className="mt-1.5 text-sm text-muted">{requirement.description}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                No structured eligibility requirements have been recorded for this listing. Read the
                official source before applying.
              </p>
            )}

            {opportunity.applicantTypes.length > 0 ? (
              <div className="space-y-2 pt-2">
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
          </section>
        </div>

        <aside className="space-y-6">
          <div className="rounded-sm border border-line bg-ink-900 p-5">
            <h2 className="mb-4 eyebrow">Key facts</h2>
            <dl className="space-y-3 text-sm">
              {facts.map((fact) => (
                <div key={fact.label} className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted">{fact.label}</dt>
                  <dd className="text-right text-cream">{fact.value}</dd>
                </div>
              ))}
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
              before applying.
            </p>
          </div>
        </aside>
      </article>
    </div>
  );
}
