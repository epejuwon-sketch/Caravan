import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { PaymentStatusNotice } from '@/components/billing/payment-status-notice';
import { UsageMeter } from '@/components/billing/usage-meter';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import { selfBillingScope } from '@/modules/billing/access';
import {
  entitlementLabel,
  formatLimit,
  limitLabel,
  subscriptionStatusLabel,
} from '@/modules/billing/labels';
import { loadUsageSummary } from '@/modules/billing/allowances';
import { USAGE_METRIC_LABELS } from '@/modules/billing/labels';
import { loadBillingOverview } from '@/modules/billing/overview';
import { loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Billing' };
export const dynamic = 'force-dynamic';

export default async function BillingPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Billing" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/billing');

  const { context } = viewer;
  const db = getDb();
  const overview = await loadBillingOverview(db, context.actor, selfBillingScope(context.actor));
  const usage = await loadUsageSummary(db, { userId: context.actor.userId });
  const { effective, subscription } = overview;

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Billing</p>
        <h1 className="font-display text-3xl text-cream">Your plan</h1>
        <p className="max-w-2xl text-sm text-muted">
          What your account can do right now, taken from your subscription rather than from the
          pricing page.
        </p>
      </header>

      <PaymentStatusNotice status={overview.payment} />

      <FormSection
        title="Current plan"
        description={
          effective.fromSubscription
            ? 'Paid entitlements are active.'
            : 'No subscription is in force, so the free plan applies.'
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-display text-2xl text-cream">{effective.plan.name}</span>
          {subscription ? (
            <Badge variant={effective.fromSubscription ? 'positive' : 'muted'}>
              {subscriptionStatusLabel(subscription.status)}
            </Badge>
          ) : null}
          {subscription?.cancelAtPeriodEnd ? (
            <Badge variant="warning">Ends at period end</Badge>
          ) : null}
        </div>

        {subscription ? (
          <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted">Billing period</dt>
              <dd className="text-cream">
                {subscription.interval === 'year' ? 'Yearly' : 'Monthly'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Price</dt>
              <dd className="text-cream">
                {formatMinorUnits(subscription.priceMinor, subscription.currencyCode)} /{' '}
                {subscription.interval === 'year' ? 'year' : 'month'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Current period ends</dt>
              <dd className="text-cream">
                {subscription.currentPeriodEnd?.toISOString().slice(0, 10) ?? 'Not started'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Next plan</dt>
              <dd className="text-cream">
                {subscription.pendingPlanName ?? 'No change scheduled'}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="mt-4 text-sm text-muted">
            You are on the free plan. Paid plans add team seats, reminders and the AURIELA
            assistant.
          </p>
        )}

        <div className="mt-6 flex flex-wrap gap-3">
          <ButtonLink href="/billing/plans" variant="primary">
            {subscription ? 'Change plan' : 'Compare plans'}
          </ButtonLink>
          <ButtonLink href="/billing/subscription" variant="secondary">
            Manage subscription
          </ButtonLink>
          <ButtonLink href="/billing/invoices" variant="secondary">
            Invoices
          </ButtonLink>
        </div>
      </FormSection>

      <FormSection
        title="What your plan includes"
        description="Entitlements are granted by the plan your subscription is on."
      >
        <ul className="grid gap-2 text-sm text-cream sm:grid-cols-2">
          {effective.entitlements.map((entitlement) => (
            <li key={entitlement} className="flex items-start gap-2">
              <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 bg-gold-500" />
              <span>{entitlementLabel(entitlement)}</span>
            </li>
          ))}
        </ul>

        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-3">
          {Object.entries(effective.limits).map(([key, value]) => (
            <div key={key}>
              <dt className="text-xs text-muted">{limitLabel(key)}</dt>
              <dd className="text-cream">{formatLimit(value)}</dd>
            </div>
          ))}
        </dl>
      </FormSection>

      <FormSection
        title="Usage this period"
        description="Counted from your own records. A limit refuses the next action; it never deletes anything you already have."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {usage.items.map((item) => (
            <UsageMeter
              key={item.metric}
              label={USAGE_METRIC_LABELS[item.metric] ?? item.metric}
              used={item.used}
              limit={item.limit}
              periodEnd={item.metric === 'auriela_turns' ? item.periodEnd : null}
            />
          ))}
        </div>
        <p className="mt-4 text-xs text-muted">
          At a limit?{' '}
          <Link href="/billing/plans" className="text-gold-300 hover:text-gold-200">
            Compare plans
          </Link>{' '}
          or{' '}
          <Link href="/pricing" className="text-gold-300 hover:text-gold-200">
            see what each plan includes
          </Link>
          .
        </p>
      </FormSection>

      <p className="text-xs text-muted">
        Need an invoice for a payment?{' '}
        <Link href="/billing/invoices" className="text-gold-300 hover:text-gold-200">
          Open your invoice history
        </Link>
        . Public opportunity discovery is always available without a subscription.
      </p>
    </div>
  );
}
