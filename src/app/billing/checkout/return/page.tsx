import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { CheckPaymentForm } from '@/components/billing/forms';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { resolvePaymentProvider } from '@/modules/billing/payments/config';
import { reconcilePaymentAttempt } from '@/modules/billing/payments/webhooks';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Payment result' };
export const dynamic = 'force-dynamic';

const OUTCOME_COPY = {
  paid: {
    title: 'Payment verified',
    body: 'The provider confirmed this payment and your subscription is active.',
  },
  pending: {
    title: 'Payment not confirmed yet',
    body: 'The provider has not confirmed this payment. Nothing has been activated.',
  },
  failed: {
    title: 'Payment did not complete',
    body: 'The provider reported that this payment did not succeed. No access was granted.',
  },
  unknown: {
    title: 'Reference not recognised',
    body: 'CARAVAN has no payment attempt with that reference.',
  },
} as const;

/**
 * Provider return page. The reference in the URL is only a lookup key: the page
 * asks the provider directly whether money moved, so a forged return URL cannot
 * activate a subscription.
 */
export default async function CheckoutReturnPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Billing" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/billing');

  const query = await searchParams;
  const reference = typeof query.reference === 'string' ? query.reference : '';
  const db = getDb();
  const resolved = resolvePaymentProvider();

  let outcome: keyof typeof OUTCOME_COPY = 'unknown';
  let detail: string | null = null;

  if (reference && resolved.ok) {
    const result = await reconcilePaymentAttempt(db, {
      provider: resolved.provider,
      reference,
      now: new Date(),
      actorUserId: viewer.context.actor.userId,
    });
    outcome = result.status;
    detail = result.reason ?? null;
  } else if (!resolved.ok) {
    detail = resolved.message;
  } else if (!reference) {
    detail = 'The return URL did not include a payment reference.';
  }

  const copy = OUTCOME_COPY[outcome];
  const csrfToken = await getCsrfToken();

  return (
    <div className="container-page max-w-2xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Billing</p>
        <h1 className="font-display text-3xl text-cream">{copy.title}</h1>
        <p className="text-sm text-muted">{copy.body}</p>
        {detail ? <p className="text-xs text-muted">Reference: {reference || 'none'}</p> : null}
      </header>

      <FormSection
        title="Next steps"
        description="You can re-check the provider at any time; this is safe to repeat."
      >
        {reference ? (
          <CheckPaymentForm csrfToken={csrfToken} reference={reference} />
        ) : (
          <p className="text-sm text-muted">No payment reference was supplied.</p>
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          <ButtonLink href="/billing" variant="primary">
            Go to billing
          </ButtonLink>
          <ButtonLink href="/billing/invoices" variant="secondary">
            View invoices
          </ButtonLink>
        </div>
      </FormSection>
    </div>
  );
}
