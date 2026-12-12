import type { PaymentStatusSummary } from '@/modules/billing/payments/config';

/**
 * Honest payment-configuration banner. It states exactly what this environment
 * can do: no provider, sandbox, or live. It never claims a connection works when
 * it has not been exercised.
 */
export function PaymentStatusNotice({ status }: { status: PaymentStatusSummary }) {
  if (!status.configured) {
    return (
      <div className="rounded-sm border border-gold-600/40 bg-gold-500/5 px-4 py-3 text-sm">
        <p className="font-semibold text-gold-200">Payments are not enabled in this environment</p>
        <p className="mt-1 text-xs text-muted">
          {status.message} Plans and prices below are the published catalogue. No checkout can be
          completed and nothing will be charged.
        </p>
      </div>
    );
  }

  if (status.sandbox) {
    return (
      <div className="rounded-sm border border-line-strong bg-ink-900 px-4 py-3 text-sm">
        <p className="font-semibold text-cream">Payments are in sandbox mode</p>
        <p className="mt-1 text-xs text-muted">
          Provider: {status.label}. Checkout can create an attempt and a test payment can be
          recorded, but no live money moves.{' '}
          {status.liveBlocked ? 'Live mode is disabled in this build.' : ''}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-sm border border-emerald-500/40 bg-emerald-500/5 px-4 py-3 text-sm">
      <p className="font-semibold text-emerald-200">Payments are live</p>
      <p className="mt-1 text-xs text-muted">Provider: {status.label}.</p>
    </div>
  );
}
