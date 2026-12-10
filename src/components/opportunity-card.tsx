import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { VerificationBadge } from '@/components/verification-badge';
import { formatDeadlineWithZone } from '@/lib/datetime';
import { formatAmountRange } from '@/lib/money';
import { fundingTypeLabel } from '@/modules/opportunities/labels';
import type { OpportunityListItem } from '@/modules/opportunities/repository';

export function OpportunityCard({ opportunity }: { opportunity: OpportunityListItem }) {
  const amount = formatAmountRange({
    amountMin: opportunity.amountMin,
    amountMax: opportunity.amountMax,
    amountFixed: opportunity.amountFixed,
    currencyCode: opportunity.currencyCode,
    isEstimate: opportunity.amountIsEstimate,
  });
  const deadline = formatDeadlineWithZone(opportunity.closesAt, opportunity.deadlineTimezone);

  return (
    <article className="group flex h-full flex-col gap-4 rounded-sm border border-line bg-ink-900 p-5 transition-colors hover:border-gold-600">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="gold">{fundingTypeLabel(opportunity.fundingType)}</Badge>
        <VerificationBadge status={opportunity.verificationStatus} />
      </div>

      <div className="space-y-2">
        <h3 className="font-display text-xl leading-snug text-cream">
          <Link
            href={`/opportunities/${opportunity.slug}`}
            className="transition-colors group-hover:text-gold-200"
          >
            {opportunity.title}
          </Link>
        </h3>
        <p className="text-sm text-muted">
          {opportunity.providerName ?? 'Provider not recorded'}
          {opportunity.categoryName ? ` · ${opportunity.categoryName}` : ''}
        </p>
      </div>

      {opportunity.summary ? (
        <p className="line-clamp-3 text-sm leading-relaxed text-muted-strong">
          {opportunity.summary}
        </p>
      ) : null}

      <dl className="mt-auto grid gap-2 border-t border-line pt-4 text-sm">
        {amount ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-muted">Funding</dt>
            <dd className="font-semibold text-gold-300">{amount}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted">Deadline</dt>
          <dd className="text-cream">{deadline?.date ?? 'Rolling / not stated'}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted">Geography</dt>
          <dd className="text-cream">{opportunity.countryName ?? opportunity.geographicScope}</dd>
        </div>
      </dl>
    </article>
  );
}
