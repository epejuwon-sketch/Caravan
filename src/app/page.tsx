import type { Metadata } from 'next';
import Link from 'next/link';
import { ButtonLink } from '@/components/ui/button-link';
import { Badge } from '@/components/ui/badge';
import { AURIELA_RULES, getAurielaAvailability } from '@/modules/auriela/contract';
import { loadPlatformStatus } from '@/modules/opportunities/catalogue';
import { FUNDING_TYPE_LABELS } from '@/modules/opportunities/labels';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Funding and opportunity infrastructure for Nigeria',
  description:
    'CARAVAN connects individuals, organisations and institutions to legitimate funding opportunities — verified, sourced and clearly explained.',
};

const AUDIENCES = [
  'Individuals and entrepreneurs',
  'Startups and SMEs',
  'NGOs and nonprofits',
  'Hospitals and healthcare organisations',
  'Universities and research institutions',
  'Government and public institutions',
  'Foundations, investors and funding providers',
];

const VERIFICATION_STEPS = [
  {
    title: 'Sourced',
    body: 'Every record starts from an official provider page or a named, traceable source. No record exists without provenance.',
  },
  {
    title: 'Human verified',
    body: 'A CARAVAN reviewer checks the official source, the eligibility text, the amount and the deadline before publication.',
  },
  {
    title: 'Published with evidence',
    body: 'Published records show the verification status, the last verified date and a link to the official application page.',
  },
];

const ORGANISATION_POINTS = [
  'Shared organisation profile with team members and permissions.',
  'Application oversight across the team, with reviewer workflows.',
  'Deadline and document organisation for every application.',
  'Organisation-level reporting for leadership and funders.',
];

const DATA_POINTS = [
  'Sensitive organisation and applicant information is never exposed publicly.',
  'Access is checked on the server for every request, not in the browser.',
  'Audit events record sensitive actions without storing secrets.',
  'Documents are held in controlled storage; the database stores metadata only.',
];

function StatusValue({ value, tone }: { value: string; tone: 'live' | 'pending' | 'unknown' }) {
  const className =
    tone === 'live' ? 'text-emerald-300' : tone === 'pending' ? 'text-gold-300' : 'text-muted';
  return <span className={`font-semibold ${className}`}>{value}</span>;
}

export default async function HomePage() {
  const status = await loadPlatformStatus();
  const auriela = getAurielaAvailability();

  const catalogueState =
    status.catalogue === 'live'
      ? { value: 'Live', tone: 'live' as const }
      : status.catalogue === 'unconfigured'
        ? { value: 'Not configured in this environment', tone: 'unknown' as const }
        : { value: 'Temporarily unavailable', tone: 'unknown' as const };

  return (
    <>
      <section className="border-b border-line">
        <div className="container-page grid gap-12 py-16 md:py-24 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
          <div className="space-y-7">
            <p className="eyebrow">Funding infrastructure · Nigeria first</p>
            <h1 className="font-display text-4xl leading-[1.08] text-cream sm:text-5xl lg:text-6xl">
              Find the funding your work deserves,
              <span className="text-gold-300"> without the guesswork.</span>
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-muted-strong">
              CARAVAN brings grants, loans, equity, prizes, procurement, scholarships, fellowships
              and research funding into one verified catalogue — with eligibility, amounts,
              currencies and deadlines written clearly.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ButtonLink href="/opportunities">Browse the catalogue</ButtonLink>
              <ButtonLink href="#verification" variant="secondary">
                How verification works
              </ButtonLink>
            </div>
            <p className="text-sm text-muted">
              Every published listing links to its official source. CARAVAN never guarantees
              funding.
            </p>
          </div>

          <div className="rounded-sm border border-line bg-ink-900 p-6">
            <h2 className="mb-4 eyebrow">Every listing includes</h2>
            <ul className="space-y-4 text-sm">
              {[
                'Official application link and source attribution',
                'Verification status and last verified date',
                'Funding amount, currency and whether it is indicative',
                'Eligible applicant types and eligibility requirements',
                'Opening and closing dates in a stated timezone',
              ].map((item) => (
                <li key={item} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-1.5 shrink-0 rotate-45 bg-gold-500"
                  />
                  <span className="text-muted-strong">{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-5">
              <Badge variant="gold">Multi-currency</Badge>
              <Badge variant="gold">Multi-country</Badge>
              <Badge variant="muted">No fabricated listings</Badge>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-line" aria-labelledby="coverage-heading">
        <div className="container-page py-16">
          <div className="max-w-2xl space-y-3">
            <p className="eyebrow">Coverage</p>
            <h2 id="coverage-heading" className="font-display text-3xl text-cream">
              One catalogue, every legitimate funding route
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Funding types are modelled explicitly, so filtering and eligibility are meaningful
              rather than a single undifferentiated list.
            </p>
          </div>
          <ul className="mt-8 grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
            {Object.values(FUNDING_TYPE_LABELS).map((label) => (
              <li key={label} className="bg-ink-900 px-5 py-4 text-sm text-muted-strong">
                {label}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="border-b border-line" aria-labelledby="audience-heading">
        <div className="container-page grid gap-10 py-16 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="space-y-3">
            <p className="eyebrow">Who it is for</p>
            <h2 id="audience-heading" className="font-display text-3xl text-cream">
              Built for the people doing the work
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              CARAVAN is designed for applicants and for the institutions that fund them. The
              architecture supports international expansion without a rebuild.
            </p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {AUDIENCES.map((audience) => (
              <li
                key={audience}
                className="rounded-sm border border-line bg-ink-900 px-4 py-3 text-sm text-muted-strong"
              >
                {audience}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="verification" className="scroll-mt-24 border-b border-line">
        <div className="container-page py-16">
          <div className="max-w-2xl space-y-3">
            <p className="eyebrow">Verification policy</p>
            <h2 className="font-display text-3xl text-cream">
              Nothing is published until a person has checked the source
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              AI can help draft and summarise, but it cannot publish. A record must be verified,
              carry a verification date and reference its source before it appears in the public
              catalogue.
            </p>
          </div>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {VERIFICATION_STEPS.map((step, index) => (
              <li key={step.title} className="rounded-sm border border-line bg-ink-900 p-6">
                <p className="font-display text-2xl text-gold-400">0{index + 1}</p>
                <h3 className="mt-3 text-base font-semibold text-cream">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="auriela" className="scroll-mt-24 border-b border-line">
        <div className="container-page grid gap-10 py-16 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="eyebrow">AURIELA</p>
              {auriela.available ? (
                <Badge variant="positive">Available</Badge>
              ) : (
                <Badge variant="warning">Unavailable in this environment</Badge>
              )}
            </div>
            <h2 className="font-display text-3xl text-cream">
              Funding intelligence that tells you what it knows
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              AURIELA is CARAVAN&apos;s funding intelligence assistant. It is being designed to
              explain requirements, guide eligibility and help prepare applications — while making a
              clear distinction between verified platform facts and generated suggestions.
            </p>
            <p className="text-sm leading-relaxed text-muted">
              {auriela.available
                ? `Answers are generated by ${auriela.provider} (${auriela.model}) from verified CARAVAN records.`
                : auriela.reason === 'provider_not_configured'
                  ? 'No AI provider is configured in this environment, so AURIELA is unavailable.'
                  : auriela.reason === 'credential_missing'
                    ? 'The configured provider has no credential available, so AURIELA is unavailable.'
                    : 'The configured provider is not supported by this build, so AURIELA is unavailable.'}
            </p>
            <p className="text-sm leading-relaxed text-muted">
              {auriela.available ? (
                <Link href="/auriela" className="text-gold-300 hover:text-gold-200">
                  Ask AURIELA a question →
                </Link>
              ) : (
                <Link href="/opportunities" className="text-gold-300 hover:text-gold-200">
                  Search the verified catalogue instead →
                </Link>
              )}
            </p>
          </div>
          <div className="rounded-sm border border-line bg-ink-900 p-6">
            <h3 className="mb-4 eyebrow">Rules AURIELA must follow</h3>
            <ul className="space-y-3 text-sm">
              {AURIELA_RULES.map((rule) => (
                <li key={rule} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-1.5 shrink-0 rotate-45 bg-gold-500"
                  />
                  <span className="text-muted-strong">{rule}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="organisations" className="scroll-mt-24 border-b border-line">
        <div className="container-page grid gap-10 py-16 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="eyebrow">For organisations</p>
              <Badge variant="warning">In development</Badge>
            </div>
            <h2 className="font-display text-3xl text-cream">
              One workspace for the whole application effort
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              Organisations will manage members, permissions and applications in one place, with
              reviewer workflows and reporting. Organisation isolation is enforced server-side from
              the first milestone.
            </p>
          </div>
          <ul className="space-y-3">
            {ORGANISATION_POINTS.map((point) => (
              <li
                key={point}
                className="rounded-sm border border-line bg-ink-900 px-5 py-4 text-sm text-muted-strong"
              >
                {point}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="data-handling" className="scroll-mt-24 border-b border-line">
        <div className="container-page grid gap-10 py-16 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-3">
            <p className="eyebrow">Data handling</p>
            <h2 className="font-display text-3xl text-cream">
              Private by default, auditable by design
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              The public catalogue is public. Everything else — profiles, applications, documents
              and organisation records — requires an authorised session.
            </p>
          </div>
          <ul className="space-y-3">
            {DATA_POINTS.map((point) => (
              <li
                key={point}
                className="flex gap-3 rounded-sm border border-line bg-ink-900 px-5 py-4 text-sm text-muted-strong"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-1.5 shrink-0 rotate-45 bg-gold-500"
                />
                {point}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="status" className="scroll-mt-24">
        <div className="container-page py-16">
          <div className="max-w-2xl space-y-3">
            <p className="eyebrow">Platform status</p>
            <h2 className="font-display text-3xl text-cream">What is actually available today</h2>
            <p className="text-sm leading-relaxed text-muted">
              This panel reports real system state. It is not a marketing dashboard.
            </p>
          </div>
          <dl className="mt-8 grid gap-px overflow-hidden rounded-sm border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            <div className="bg-ink-900 px-5 py-4">
              <dt className="text-xs tracking-wide text-muted uppercase">Public catalogue</dt>
              <dd className="mt-1 text-sm">
                <StatusValue value={catalogueState.value} tone={catalogueState.tone} />
              </dd>
            </div>
            <div className="bg-ink-900 px-5 py-4">
              <dt className="text-xs tracking-wide text-muted uppercase">
                Published opportunities
              </dt>
              <dd className="mt-1 text-sm">
                <StatusValue
                  value={
                    status.publishedOpportunities === null
                      ? 'Unknown — no database connection'
                      : String(status.publishedOpportunities)
                  }
                  tone={status.publishedOpportunities === null ? 'unknown' : 'live'}
                />
              </dd>
            </div>
            <div className="bg-ink-900 px-5 py-4">
              <dt className="text-xs tracking-wide text-muted uppercase">AURIELA</dt>
              <dd className="mt-1 text-sm">
                {auriela.available ? (
                  <StatusValue value="Available" tone="live" />
                ) : (
                  <StatusValue value="Unavailable in this environment" tone="unknown" />
                )}
              </dd>
            </div>
            <div className="bg-ink-900 px-5 py-4">
              <dt className="text-xs tracking-wide text-muted uppercase">Accounts and sign-in</dt>
              <dd className="mt-1 text-sm">
                {status.catalogue === 'unconfigured' ? (
                  <StatusValue value="Not configured in this environment" tone="unknown" />
                ) : (
                  <StatusValue value="Available" tone="live" />
                )}
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </>
  );
}
