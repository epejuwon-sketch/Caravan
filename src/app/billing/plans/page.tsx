import type { Metadata } from 'next';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { CheckoutForm } from '@/components/billing/forms';
import { PaymentStatusNotice } from '@/components/billing/payment-status-notice';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { formatMinorUnits } from '@/lib/money';
import { selfBillingScope } from '@/modules/billing/access';
import { advertisedButNotOperational } from '@/modules/billing/gates';
import { entitlementLabel, formatLimit, limitLabel } from '@/modules/billing/labels';
import { loadBillingOverview, loadPlanViews } from '@/modules/billing/overview';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Plans and pricing' };
export const dynamic = 'force-dynamic';

export default async function PlansPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Plans" />;

  const db = getDb();
  const plans = await loadPlanViews(db);
  // Advertised but not yet built. Marked in place, so nobody buys Pro expecting
  // advanced matching this week.
  const planned = new Set(advertisedButNotOperational().map((row) => row.entitlement));

  const signedIn = viewer.status === 'authenticated';
  const csrfToken = signedIn ? await getCsrfToken() : '';
  const overview = signedIn
    ? await loadBillingOverview(db, viewer.context.actor, selfBillingScope(viewer.context.actor))
    : null;

  const disabledReason = !signedIn
    ? null
    : overview && !overview.payment.configured
      ? 'Payments are not configured in this environment, so checkout cannot be completed. The prices shown are the published catalogue.'
      : null;

  return (
    <div className="container-page max-w-6xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Plans</p>
        <h1 className="font-display text-3xl text-cream">Plans and pricing</h1>
        <p className="max-w-2xl text-sm text-muted">
          Public opportunity discovery is free for everyone. Paid plans add workflow, team and
          intelligence features. Prices are stored per plan, currently in Nigerian naira. Nothing is
          charged until a payment provider confirms a payment.
        </p>
      </header>

      {overview ? <PaymentStatusNotice status={overview.payment} /> : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((plan) => {
          const isCurrent = overview?.effective.plan.code === plan.code;
          return (
            <section
              key={plan.code}
              aria-label={`${plan.name} plan`}
              className={`flex flex-col rounded-sm border p-6 ${
                isCurrent ? 'border-gold-500/60 bg-gold-500/5' : 'border-line bg-ink-900/60'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl text-cream">{plan.name}</h2>
                  <p className="mt-1 text-xs text-muted">{plan.description}</p>
                </div>
                {isCurrent ? <Badge variant="gold">Current</Badge> : null}
              </div>

              <p className="mt-4 text-2xl font-semibold text-cream">
                {plan.monthlyPriceMinor === null || !plan.currencyCode
                  ? 'Quoted'
                  : formatMinorUnits(plan.monthlyPriceMinor, plan.currencyCode)}
                <span className="text-sm font-normal text-muted">
                  {plan.monthlyPriceMinor === null ? ' by our team' : ' / month'}
                </span>
              </p>
              {plan.yearlyPriceMinor !== null && plan.currencyCode ? (
                <p className="text-xs text-muted">
                  {formatMinorUnits(plan.yearlyPriceMinor, plan.currencyCode)} per year
                </p>
              ) : null}

              <ul className="mt-4 space-y-1.5 text-sm text-muted-strong">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 bg-gold-500" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <dl className="mt-4 space-y-1 text-xs text-muted">
                {Object.entries(plan.limits).map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-2">
                    <dt>{limitLabel(key)}</dt>
                    <dd className="text-muted-strong">{formatLimit(value)}</dd>
                  </div>
                ))}
              </dl>

              <p className="mt-4 text-[0.6875rem] text-muted">
                Includes:{' '}
                {plan.entitlements.map((entitlement, index) => (
                  <span key={entitlement}>
                    {index > 0 ? ' · ' : ''}
                    {entitlementLabel(entitlement)}
                    {planned.has(entitlement) ? ' (planned)' : ''}
                  </span>
                ))}
              </p>

              <div className="mt-auto pt-5">
                {plan.requiresOrganisation ? (
                  <p className="text-xs text-muted">
                    Sold to organisations. Start it from your organisation’s billing page.
                  </p>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>

      {planned.size > 0 ? (
        <p className="text-xs text-muted">
          Items marked <span className="text-muted-strong">(planned)</span> are part of a plan’s
          published scope but are not available yet. They are listed so the catalogue is complete;
          each one is announced when it ships, and none of them is the reason to subscribe today.
        </p>
      ) : null}

      <section aria-label="Checkout" className="rounded-sm border border-line bg-ink-900/60 p-6">
        <h2 className="font-display text-xl text-cream">Start a subscription</h2>
        {signedIn ? (
          <>
            <p className="mt-1 text-sm text-muted">
              {overview?.subscription
                ? 'An upgrade starts a new payment. Downgrades are scheduled from your subscription page.'
                : 'Choose a plan and a billing period. You will be sent to the payment provider.'}
            </p>
            <div className="mt-5">
              <CheckoutForm
                plans={plans}
                csrfToken={csrfToken}
                supersedesSubscriptionId={overview?.subscription?.id}
                disabledReason={disabledReason}
              />
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted">
              Sign in to start a subscription. You can browse the catalogue and every opportunity
              without an account.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <ButtonLink href="/sign-in?next=/billing/plans" variant="primary">
                Sign in to subscribe
              </ButtonLink>
              <ButtonLink href="/opportunities" variant="secondary">
                Browse opportunities
              </ButtonLink>
            </div>
          </>
        )}
      </section>

      <p className="text-xs text-muted">
        Prices are stored in the database as integer minor units and shown exactly as stored. A plan
        listing is a price, not a purchase: only a verified payment activates a plan.
      </p>
    </div>
  );
}
