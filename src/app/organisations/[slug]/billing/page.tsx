import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { CheckoutForm, SubscriptionActions } from '@/components/billing/forms';
import { PaymentStatusNotice } from '@/components/billing/payment-status-notice';
import { UsageMeter } from '@/components/billing/usage-meter';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import {
  entitlementLabel,
  INVOICE_STATUS_LABELS,
  subscriptionStatusLabel,
} from '@/modules/billing/labels';
import { loadUsageSummary } from '@/modules/billing/allowances';
import { loadBillingOverview, loadPlanViews } from '@/modules/billing/overview';
import { USAGE_METRIC_LABELS } from '@/modules/billing/labels';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canOrganisation, getOrganisationRole } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation billing' };
export const dynamic = 'force-dynamic';

export default async function OrganisationBillingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Organisation billing" />;
  if (viewer.status === 'anonymous') {
    redirect(`/sign-in?next=/organisations/${slug}/billing`);
  }

  const { context } = viewer;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, context.actor, slug);
  if (!organisation) notFound();

  const role = getOrganisationRole(context.actor, organisation.id);
  if (!role || !canOrganisation(role, 'org.billing.read')) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Organisation billing</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Billing for {organisation.name} is visible to its owners and administrators. Ask an owner
          if you need access.
        </p>
        <Link href={`/organisations/${slug}`} className="text-sm text-gold-300 hover:text-gold-200">
          ← Back to the organisation
        </Link>
      </div>
    );
  }

  const scope = { scope: 'organisation' as const, organisationId: organisation.id };
  const overview = await loadBillingOverview(db, context.actor, scope);
  const usage = await loadUsageSummary(db, {
    userId: context.actor.userId,
    organisationId: organisation.id,
  });
  const plans = (await loadPlanViews(db)).filter((plan) => plan.requiresOrganisation);
  const csrfToken = await getCsrfToken();
  const subscription = overview.subscription;

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <Link href={`/organisations/${slug}`} className="text-xs text-gold-300 hover:text-gold-200">
          ← {organisation.name}
        </Link>
        <h1 className="font-display text-3xl text-cream">Organisation billing</h1>
        <p className="max-w-2xl text-sm text-muted">
          Seats, shared applications and reporting for {organisation.name}. Only an owner can start
          or cancel a subscription; administrators can see it.
        </p>
      </header>

      <PaymentStatusNotice status={overview.payment} />

      <FormSection
        title="Current plan"
        description="The plan this organisation is entitled to right now."
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-display text-2xl text-cream">{overview.effective.plan.name}</span>
          {subscription ? (
            <Badge variant={overview.effective.fromSubscription ? 'positive' : 'muted'}>
              {subscriptionStatusLabel(subscription.status)}
            </Badge>
          ) : (
            <Badge>No organisation plan</Badge>
          )}
        </div>

        {subscription ? (
          <>
            <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted">Price</dt>
                <dd className="text-cream">
                  {formatMinorUnits(subscription.priceMinor, subscription.currencyCode)} /{' '}
                  {subscription.interval}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Paid through</dt>
                <dd className="text-cream">
                  {subscription.currentPeriodEnd?.toISOString().slice(0, 10) ?? 'Not started'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Seats</dt>
                <dd className="text-cream">
                  {overview.effective.limits.organisationSeats === undefined
                    ? 'Not included'
                    : overview.effective.limits.organisationSeats === null
                      ? 'Negotiated'
                      : overview.effective.limits.organisationSeats}
                </dd>
              </div>
            </dl>
            <div className="mt-6">
              <SubscriptionActions
                csrfToken={csrfToken}
                subscriptionId={subscription.id}
                organisationSlug={slug}
                cancelAtPeriodEnd={subscription.cancelAtPeriodEnd}
                status={subscription.status}
                canManage={overview.canManage}
              />
            </div>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted">
            The organisation is on the free plan. Organisation plans add team seats and shared
            workflows.
          </p>
        )}
      </FormSection>

      <FormSection
        title="Usage this period"
        description="Shared allowances are counted across the whole team, so five members cannot each spend the full monthly figure."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {usage.items.map((item) => (
            <UsageMeter
              key={item.metric}
              label={USAGE_METRIC_LABELS[item.metric] ?? item.metric}
              used={item.used}
              limit={item.limit}
              periodEnd={item.metric === 'auriela_turns' ? item.periodEnd : null}
              shared={item.metric !== 'organisation_seats'}
            />
          ))}
        </div>
      </FormSection>

      <FormSection title="Included in this plan">
        <ul className="grid gap-2 text-sm text-cream sm:grid-cols-2">
          {overview.effective.entitlements.map((entitlement) => (
            <li key={entitlement} className="flex items-start gap-2">
              <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 bg-gold-500" />
              <span>{entitlementLabel(entitlement)}</span>
            </li>
          ))}
        </ul>
      </FormSection>

      <FormSection
        title="Start or change a plan"
        description="Checkout creates an invoice. The plan applies only after a verified payment."
      >
        <CheckoutForm
          plans={plans}
          csrfToken={csrfToken}
          organisationSlug={slug}
          supersedesSubscriptionId={subscription?.id}
          disabledReason={
            overview.payment.configured
              ? null
              : 'Payments are not configured in this environment, so checkout cannot be completed.'
          }
        />
      </FormSection>

      <FormSection title="Invoices">
        {overview.invoices.length === 0 ? (
          <p className="text-sm text-muted">No invoices have been issued to this organisation.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {overview.invoices.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/billing/invoices/${invoice.id}`}
                  className="text-gold-300 hover:text-gold-200"
                >
                  {invoice.number}
                </Link>
                <span className="text-muted">
                  {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status} ·{' '}
                  {formatMinorUnits(invoice.totalMinor, invoice.currencyCode)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <p className="text-xs text-muted">
        Personal billing lives on your{' '}
        <Link href="/billing" className="text-gold-300 hover:text-gold-200">
          own billing page
        </Link>
        . The two scopes never share entitlements.
      </p>
    </div>
  );
}
