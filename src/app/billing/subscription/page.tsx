import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { PlanChangeForm, SubscriptionActions } from '@/components/billing/forms';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import { selfBillingScope } from '@/modules/billing/access';
import { entitlementLabel, subscriptionStatusLabel } from '@/modules/billing/labels';
import { loadBillingOverview, loadPlanViews } from '@/modules/billing/overview';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Manage subscription' };
export const dynamic = 'force-dynamic';

export default async function SubscriptionPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Subscription" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/billing/subscription');

  const { context } = viewer;
  const db = getDb();
  const overview = await loadBillingOverview(db, context.actor, selfBillingScope(context.actor));
  const plans = await loadPlanViews(db);
  const csrfToken = await getCsrfToken();
  const subscription = overview.subscription;

  // Only plans ranked at or below the current one can be scheduled from here.
  const currentRank =
    plans.find((plan) => plan.code === overview.effective.plan.code)?.sortOrder ?? 0;
  const downgradePlans = plans.filter(
    (plan) =>
      plan.sortOrder <= currentRank &&
      plan.monthlyPriceMinor !== null &&
      !plan.requiresOrganisation,
  );

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Billing</p>
        <h1 className="font-display text-3xl text-cream">Manage subscription</h1>
        <p className="max-w-2xl text-sm text-muted">
          Cancellations and plan changes take effect at the end of the period you have paid for.
          Nothing here can charge you.
        </p>
      </header>

      {!subscription ? (
        <FormSection title="No subscription" description="You are on the free plan.">
          <p className="text-sm text-muted">
            There is nothing to manage yet. Compare plans to start one.
          </p>
        </FormSection>
      ) : (
        <>
          <FormSection title="Subscription" description="The record that grants paid entitlements.">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-display text-xl text-cream">{subscription.planName}</span>
              <Badge variant={overview.effective.fromSubscription ? 'positive' : 'muted'}>
                {subscriptionStatusLabel(subscription.status)}
              </Badge>
            </div>

            <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Billing period</dt>
                <dd className="text-cream">
                  {subscription.interval === 'year' ? 'Yearly' : 'Monthly'} —{' '}
                  {formatMinorUnits(subscription.priceMinor, subscription.currencyCode)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Paid through</dt>
                <dd className="text-cream">
                  {subscription.currentPeriodEnd?.toISOString().slice(0, 10) ?? 'Not started'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Scheduled change</dt>
                <dd className="text-cream">{subscription.pendingPlanName ?? 'None'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Entitlements now</dt>
                <dd className="text-cream">
                  {overview.effective.entitlements.map(entitlementLabel).length} active
                </dd>
              </div>
            </dl>

            <div className="mt-6">
              <SubscriptionActions
                csrfToken={csrfToken}
                subscriptionId={subscription.id}
                cancelAtPeriodEnd={subscription.cancelAtPeriodEnd}
                status={subscription.status}
                canManage={overview.canManage}
              />
            </div>
          </FormSection>

          {downgradePlans.length > 0 && subscription.status !== 'pending' ? (
            <FormSection
              title="Schedule a plan change"
              description="Downgrades apply at the next renewal. Upgrades start a new checkout."
            >
              <PlanChangeForm
                csrfToken={csrfToken}
                subscriptionId={subscription.id}
                plans={downgradePlans}
              />
            </FormSection>
          ) : null}
        </>
      )}
    </div>
  );
}
