import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { VerificationBadge } from '@/components/verification-badge';
import { formatDeadlineWithZone } from '@/lib/datetime';
import { formatAmountRange } from '@/lib/money';
import { fundingTypeLabel } from '@/modules/opportunities/labels';
import { OUTCOME_SHORT_LABELS, OUTCOME_VARIANTS } from '@/modules/eligibility/labels';
import type { MatchResult } from '@/modules/eligibility/recommend';

export function MatchCard({ result }: { result: MatchResult }) {
  const { opportunity, evaluation } = result;
  const deadline = formatDeadlineWithZone(opportunity.closesAt, opportunity.deadlineTimezone);
  const amount = formatAmountRange({
    amountMin: opportunity.amountMin,
    amountMax: opportunity.amountMax,
    amountFixed: opportunity.amountFixed,
    currencyCode: opportunity.currencyCode,
    isEstimate: opportunity.amountIsEstimate,
  });

  const unresolved = evaluation.verdicts.filter(
    (verdict) => verdict.status === 'unknown' || verdict.status === 'needs_review',
  );

  return (
    <article className="flex h-full flex-col gap-4 rounded-sm border border-line bg-ink-900 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={OUTCOME_VARIANTS[evaluation.outcome]}>
          {OUTCOME_SHORT_LABELS[evaluation.outcome]}
        </Badge>
        <Badge variant="gold">{fundingTypeLabel(opportunity.fundingType)}</Badge>
        <VerificationBadge status={opportunity.verificationStatus} />
      </div>

      <div className="space-y-1">
        <h3 className="font-display text-xl leading-snug text-cream">
          <Link href={`/matches/${opportunity.slug}`} className="hover:text-gold-200">
            {opportunity.title}
          </Link>
        </h3>
        <p className="text-sm text-muted">
          {opportunity.providerName ?? 'Provider not recorded'}
          {opportunity.countryName ? ` · ${opportunity.countryName}` : ''}
          {amount ? ` · ${amount}` : ''}
        </p>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div className="rounded-sm border border-line/70 px-2 py-1.5">
          <dt className="text-muted">Met</dt>
          <dd className="text-sm text-emerald-300">
            {evaluation.counts.mandatoryMet + evaluation.counts.preferredMet}
          </dd>
        </div>
        <div className="rounded-sm border border-line/70 px-2 py-1.5">
          <dt className="text-muted">Unknown</dt>
          <dd className="text-sm text-amber-200">
            {evaluation.counts.mandatoryUnknown + evaluation.counts.preferredUnknown}
          </dd>
        </div>
        <div className="rounded-sm border border-line/70 px-2 py-1.5">
          <dt className="text-muted">Not met</dt>
          <dd className="text-sm text-red-300">
            {evaluation.counts.mandatoryFailed + evaluation.counts.preferredFailed}
          </dd>
        </div>
      </dl>

      {unresolved.length > 0 ? (
        <p className="text-xs text-muted">
          Needs from you:{' '}
          {evaluation.suggestedProfileFields.slice(0, 3).join(', ') || 'no profile changes'}
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted">
        <span>
          {deadline ? `Closes ${deadline.date} (${deadline.zone})` : 'No deadline stated'}
        </span>
        <Link href={`/matches/${opportunity.slug}`} className="text-gold-300 hover:text-gold-200">
          Why this match →
        </Link>
      </div>
    </article>
  );
}
