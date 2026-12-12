import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ExplainMatchForm, SaveMatchForm } from '@/components/matches/match-actions';
import { SaveOpportunityButton } from '@/components/matches/save-opportunity-button';
import { Badge } from '@/components/ui/badge';
import { VerificationBadge } from '@/components/verification-badge';
import { StartApplicationPanel } from '@/components/workspace/start-panel';
import { formatDeadlineWithZone, formatTimestamp } from '@/lib/datetime';
import { formatAmountRange } from '@/lib/money';
import { getAurielaAvailability } from '@/modules/auriela/contract';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { loadMatchDetail } from '@/modules/eligibility/service';
import {
  OUTCOME_LABELS,
  OUTCOME_VARIANTS,
  VERDICT_LABELS,
  VERDICT_VARIANTS,
  ELIGIBILITY_KIND_LABELS,
} from '@/modules/eligibility/labels';
import { fundingTypeLabel } from '@/modules/opportunities/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Match detail' };
export const dynamic = 'force-dynamic';

const VERDICT_ORDER = ['not_met', 'unknown', 'needs_review', 'met'] as const;

export default async function MatchDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Eligibility matching" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/matches');
  }

  const { slug } = await params;
  const db = getDb();
  const view = await loadMatchDetail(db, viewer.context.actor, slug);

  if (view.status === 'no_profile') {
    redirect('/profile');
  }
  if (view.status === 'not_found') {
    notFound();
  }
  if (view.status === 'matching_disabled') {
    return (
      <div className="container-page space-y-4 py-12">
        <h1 className="font-display text-2xl text-cream">Matching is switched off</h1>
        <p className="text-sm text-muted">
          Turn matching on in{' '}
          <Link href="/profile" className="text-gold-300 hover:text-gold-200">
            your profile
          </Link>{' '}
          to see evaluations.
        </p>
      </div>
    );
  }

  const { result, isSaved, isSavedOpportunity, explanationConversationId, profile } = view;
  const { opportunity, evaluation } = result;
  const csrfToken = await getCsrfToken();
  const availability = getAurielaAvailability();
  const deadline = formatDeadlineWithZone(opportunity.closesAt, opportunity.deadlineTimezone);
  const amount = formatAmountRange({
    amountMin: opportunity.amountMin,
    amountMax: opportunity.amountMax,
    amountFixed: opportunity.amountFixed,
    currencyCode: opportunity.currencyCode,
    isEstimate: opportunity.amountIsEstimate,
  });

  const openItems = evaluation.verdicts.filter(
    (verdict) => verdict.status === 'unknown' || verdict.status === 'needs_review',
  );

  const grouped = VERDICT_ORDER.map((status) => ({
    status,
    verdicts: evaluation.verdicts.filter((verdict) => verdict.status === status),
  })).filter((group) => group.verdicts.length > 0);

  return (
    <div className="container-page space-y-8 py-12">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/matches" className="hover:text-gold-300">
          Matches
        </Link>{' '}
        / <span>{opportunity.title}</span>
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={OUTCOME_VARIANTS[evaluation.outcome]}>
            {OUTCOME_LABELS[evaluation.outcome]}
          </Badge>
          <Badge variant="gold">{fundingTypeLabel(opportunity.fundingType)}</Badge>
          <VerificationBadge status={opportunity.verificationStatus} />
          {result.expired ? <Badge variant="danger">Deadline passed</Badge> : null}
        </div>
        <h1 className="font-display text-3xl text-cream">{opportunity.title}</h1>
        <p className="text-sm text-muted">
          {opportunity.providerName ?? 'Provider not recorded'}
          {opportunity.countryName ? ` · ${opportunity.countryName}` : ''}
          {amount ? ` · ${amount}` : ''}
          {deadline ? ` · Closes ${deadline.date} (${deadline.zone})` : ' · No deadline stated'}
        </p>
        <p className="text-xs text-muted">
          Evaluated {formatTimestamp(evaluation.evaluatedAt)} · rule version eligibility-1 ·{' '}
          <a
            href={opportunity.officialUrl}
            rel="noreferrer noopener"
            target="_blank"
            className="text-gold-300 hover:text-gold-200"
          >
            Official source
          </a>
          {opportunity.sourceName ? ` · via ${opportunity.sourceName}` : ''}
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-4">
        {[
          { label: 'Met', value: evaluation.counts.mandatoryMet + evaluation.counts.preferredMet },
          {
            label: 'Unknown',
            value: evaluation.counts.mandatoryUnknown + evaluation.counts.preferredUnknown,
          },
          { label: 'Needs review', value: evaluation.counts.mandatoryReview },
          {
            label: 'Not met',
            value: evaluation.counts.mandatoryFailed + evaluation.counts.preferredFailed,
          },
        ].map((item) => (
          <div key={item.label} className="rounded-sm border border-line bg-ink-900/60 px-4 py-3">
            <p className="text-xs text-muted">{item.label}</p>
            <p className="mt-1 text-2xl text-cream">{item.value}</p>
          </div>
        ))}
      </section>

      <p className="max-w-3xl text-sm text-muted">
        {evaluation.score === null
          ? 'No match percentage is shown, because a stated mandatory requirement is not met or nothing in this record could be checked. A percentage would suggest a closeness that the rules do not support.'
          : `${evaluation.score}% of the requirements CARAVAN could check are met. This measures coverage of the record's stated criteria; it is not a probability of being funded.`}
      </p>

      <section className="space-y-5">
        <h2 className="font-display text-xl text-cream">Requirement by requirement</h2>
        {grouped.map((group) => (
          <div key={group.status} className="space-y-3">
            <h3 className="text-xs font-semibold tracking-[0.18em] text-muted uppercase">
              {VERDICT_LABELS[group.status]} ({group.verdicts.length})
            </h3>
            <ul className="space-y-2">
              {group.verdicts.map((verdict) => (
                <li
                  key={`${verdict.requirementId ?? verdict.kind}-${verdict.label}`}
                  className="rounded-sm border border-line bg-ink-900/60 p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={VERDICT_VARIANTS[verdict.status]}>
                      {VERDICT_LABELS[verdict.status]}
                    </Badge>
                    <span className="text-sm font-semibold text-cream">{verdict.label}</span>
                    <span className="text-xs text-muted">
                      {ELIGIBILITY_KIND_LABELS[verdict.kind]} ·{' '}
                      {verdict.isExclusion
                        ? 'exclusion'
                        : verdict.isMandatory
                          ? 'mandatory'
                          : 'preferred'}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-muted-strong">{verdict.reason}</p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {openItems.length > 0 ? (
        <section className="rounded-sm border border-amber-800/50 bg-amber-500/5 p-5">
          <h2 className="font-display text-lg text-cream">What is still open</h2>
          {evaluation.suggestedProfileFields.length > 0 ? (
            <>
              <h3 className="mt-3 text-xs font-semibold tracking-[0.18em] text-muted uppercase">
                Add to your profile
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-strong">
                {evaluation.suggestedProfileFields.map((field) => (
                  <li key={field}>{field}</li>
                ))}
              </ul>
            </>
          ) : null}
          <h3 className="mt-4 text-xs font-semibold tracking-[0.18em] text-muted uppercase">
            Check before applying
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-strong">
            {openItems.map((verdict) => (
              <li key={`${verdict.requirementId ?? verdict.kind}-${verdict.label}`}>
                <span className="text-cream">{verdict.label}:</span> {verdict.reason}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Adding information may change the result. It cannot change what the record states.
          </p>
          <Link
            href="/profile"
            className="mt-3 inline-block text-sm text-gold-300 hover:text-gold-200"
          >
            Update your profile →
          </Link>
        </section>
      ) : null}

      <section className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-sm border border-line bg-ink-900/60 p-5">
          <h2 className="font-display text-lg text-cream">Save and track</h2>
          <p className="text-sm text-muted">
            Saving stores this evaluation against your profile so you can return to it. Saving the
            opportunity adds it to your saved list.
          </p>
          <SaveMatchForm
            csrfToken={csrfToken}
            slug={opportunity.slug}
            organisationId={profile.organisationId}
            alreadySaved={isSaved}
          />
          <SaveOpportunityButton
            csrfToken={csrfToken}
            opportunityId={opportunity.id}
            saved={isSavedOpportunity}
          />
        </div>

        <div className="space-y-4 rounded-sm border border-line bg-ink-900/60 p-5">
          <h2 className="font-display text-lg text-cream">Ask AURIELA to explain</h2>
          {availability.available ? (
            <>
              <p className="text-sm text-muted">
                AURIELA explains this evaluation in plain language. It cannot change the verdicts
                above, and it never decides eligibility.
              </p>
              <ExplainMatchForm
                csrfToken={csrfToken}
                slug={opportunity.slug}
                organisationId={profile.organisationId}
              />
              {explanationConversationId ? (
                <Link
                  href={`/auriela/${explanationConversationId}`}
                  className="inline-block text-sm text-gold-300 hover:text-gold-200"
                >
                  Open the previous explanation →
                </Link>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted">
              AURIELA is not configured in this environment, so no explanation can be generated. The
              requirement-by-requirement breakdown above is produced by CARAVAN itself and does not
              depend on an AI provider.
            </p>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-sm border border-line bg-ink-900/60 p-5">
        <h2 className="font-display text-lg text-cream">Prepare an application</h2>
        <StartApplicationPanel slug={opportunity.slug} />
      </section>

      <p className="text-xs text-muted">
        The evaluation is a decision aid, not a decision.{' '}
        <a
          href={opportunity.officialUrl}
          rel="noreferrer noopener"
          target="_blank"
          className="text-gold-300 hover:text-gold-200"
        >
          Read the official guidance
        </a>{' '}
        before applying.
      </p>
    </div>
  );
}
