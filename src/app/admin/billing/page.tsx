import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { sql } from 'drizzle-orm';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { PaymentStatusNotice } from '@/components/billing/payment-status-notice';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import { listPublicPlans } from '@/modules/billing/plans';
import { describePaymentStatus } from '@/modules/billing/payments/config';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Billing administration' };
export const dynamic = 'force-dynamic';

export default async function AdminBillingPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Billing administration" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/billing');

  if (!canPlatform(viewer.context.actor.platformRole, 'platform.billing.manage')) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Billing administration</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          This console is limited to platform owners.
        </p>
      </div>
    );
  }

  const db = getDb();
  const plans = await listPublicPlans(db);
  const payment = describePaymentStatus();

  const statusRows = await db.execute<{ status: string; total: number }>(
    sql`select status::text as status, count(*)::int as total from subscriptions group by status order by status`,
  );
  const invoiceRows = await db.execute<{ status: string; total: number }>(
    sql`select status::text as status, count(*)::int as total from invoices group by status order by status`,
  );
  const webhookRows = await db.execute<{ status: string; total: number }>(
    sql`select status::text as status, count(*)::int as total from payment_webhook_events group by status order by status`,
  );

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform</p>
        <h1 className="font-display text-3xl text-cream">Billing administration</h1>
        <p className="max-w-2xl text-sm text-muted">
          Live counts from the database. Nothing on this page is a projection or a target.
        </p>
      </header>

      <PaymentStatusNotice status={payment} />

      <FormSection
        title="Provider configuration"
        description="Read-only. Credentials are environment variables and are never shown."
      >
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Provider</dt>
            <dd className="text-cream">{payment.providerName ?? 'None configured'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Mode</dt>
            <dd className="text-cream">{payment.mode ?? 'n/a'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Live payments</dt>
            <dd className="text-cream">
              {payment.liveBlocked ? 'Disabled in this build' : 'Enabled'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Status</dt>
            <dd className="text-cream">{payment.configured ? 'Configured' : payment.reason}</dd>
          </div>
        </dl>
      </FormSection>

      <FormSection title="Plan catalogue">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Subscription plans</caption>
            <thead className="border-b border-line text-xs tracking-wide text-muted uppercase">
              <tr>
                <th scope="col" className="py-2">
                  Plan
                </th>
                <th scope="col" className="py-2 text-right">
                  Monthly
                </th>
                <th scope="col" className="py-2 text-right">
                  Yearly
                </th>
                <th scope="col" className="py-2">
                  Scope
                </th>
                <th scope="col" className="py-2">
                  Entitlements
                </th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => (
                <tr key={plan.id} className="border-b border-line/60 last:border-0">
                  <td className="py-3 text-cream">{plan.name}</td>
                  <td className="py-3 text-right text-muted-strong">
                    {plan.monthlyPriceMinor === null
                      ? '—'
                      : formatMinorUnits(plan.monthlyPriceMinor, plan.currencyCode)}
                  </td>
                  <td className="py-3 text-right text-muted-strong">
                    {plan.yearlyPriceMinor === null
                      ? '—'
                      : formatMinorUnits(plan.yearlyPriceMinor, plan.currencyCode)}
                  </td>
                  <td className="py-3 text-muted">
                    {plan.requiresOrganisation ? 'Organisation' : 'Individual'}
                  </td>
                  <td className="py-3 text-muted">{plan.entitlements.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FormSection>

      <div className="grid gap-4 md:grid-cols-3">
        <FormSection title="Subscriptions">
          {statusRows.rows.length === 0 ? (
            <p className="text-sm text-muted">No subscriptions yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {statusRows.rows.map((row) => (
                <li key={row.status} className="flex items-center justify-between gap-2">
                  <Badge variant="muted">{row.status.replace(/_/g, ' ')}</Badge>
                  <span className="text-cream">{row.total}</span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>

        <FormSection title="Invoices">
          {invoiceRows.rows.length === 0 ? (
            <p className="text-sm text-muted">No invoices yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {invoiceRows.rows.map((row) => (
                <li key={row.status} className="flex items-center justify-between gap-2">
                  <Badge variant="muted">{row.status}</Badge>
                  <span className="text-cream">{row.total}</span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>

        <FormSection title="Webhook deliveries">
          {webhookRows.rows.length === 0 ? (
            <p className="text-sm text-muted">No webhook deliveries recorded.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {webhookRows.rows.map((row) => (
                <li key={row.status} className="flex items-center justify-between gap-2">
                  <Badge variant={row.status === 'rejected' ? 'danger' : 'muted'}>
                    {row.status}
                  </Badge>
                  <span className="text-cream">{row.total}</span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>

      <p className="text-xs text-muted">
        Refund records are stored when a provider reports one, but no refund API is wired in this
        milestone. Nothing here can move money.
      </p>
    </div>
  );
}
