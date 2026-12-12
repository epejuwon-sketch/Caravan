import { Badge } from '@/components/ui/badge';

export type UsageMeterProps = {
  label: string;
  used: number;
  /** `null` = no published ceiling, `undefined` = not included in the plan. */
  limit: number | null | undefined;
  periodEnd?: Date | null;
  shared?: boolean;
  detail?: string;
};

function formatCount(value: number): string {
  return new Intl.NumberFormat('en-NG').format(value);
}

/**
 * One allowance, shown as it is. The bar is a reading of stored usage, never an
 * estimate, and a plan with no published ceiling says so instead of drawing a
 * full bar.
 */
export function UsageMeter({ label, used, limit, periodEnd, shared, detail }: UsageMeterProps) {
  const included = limit !== undefined;
  const capped = typeof limit === 'number';
  const percentage = capped && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const atLimit = capped && used >= limit;
  const nearLimit = capped && !atLimit && limit > 0 && used / limit >= 0.8;

  return (
    <div className="rounded-sm border border-line bg-ink-900/60 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-medium tracking-wide text-muted">{label}</p>
        {shared ? <Badge variant="muted">Shared</Badge> : null}
      </div>

      <p className="mt-2 font-display text-2xl text-cream">
        {formatCount(used)}
        <span className="text-sm font-normal text-muted">
          {!included
            ? ' · not included'
            : limit === null
              ? ' · no published ceiling'
              : ` of ${formatCount(limit)}`}
        </span>
      </p>

      {capped ? (
        <div
          className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ink-800"
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
        >
          <div
            className={`h-full rounded-full ${atLimit ? 'bg-red-400' : nearLimit ? 'bg-amber-400' : 'bg-gold-500'}`}
            style={{ width: `${percentage}%` }}
          />
        </div>
      ) : null}

      <p className="mt-2 text-xs leading-relaxed text-muted">
        {atLimit
          ? 'Limit reached. Existing records are kept.'
          : capped
            ? `${formatCount(Math.max(0, limit - used))} remaining`
            : (detail ??
              (included ? 'No ceiling published for this plan.' : 'Not part of this plan.'))}
        {periodEnd ? ` · resets ${periodEnd.toISOString().slice(0, 10)}` : ''}
      </p>
    </div>
  );
}
