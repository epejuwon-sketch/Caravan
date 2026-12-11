import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { formatMinorUnits } from '@/lib/money';
import { listScopedInvoices, selfBillingScope } from '@/modules/billing/access';
import { INVOICE_STATUS_LABELS } from '@/modules/billing/labels';
import { loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Invoices' };
export const dynamic = 'force-dynamic';

export default async function InvoicesPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Invoices" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/billing/invoices');

  const db = getDb();
  const invoices = await listScopedInvoices(db, selfBillingScope(viewer.context.actor));

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Billing</p>
        <h1 className="font-display text-3xl text-cream">Invoices</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every invoice CARAVAN has issued to you. An invoice marked awaiting payment has not been
          paid and grants nothing.
        </p>
      </header>

      {invoices.length === 0 ? (
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          No invoices yet. Invoices appear here once a checkout is started.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-sm border border-line">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Your invoices</caption>
            <thead className="border-b border-line bg-ink-900 text-xs tracking-wide text-muted uppercase">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Invoice
                </th>
                <th scope="col" className="px-4 py-3">
                  Issued
                </th>
                <th scope="col" className="px-4 py-3">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id} className="border-b border-line/60 last:border-0">
                  <td className="px-4 py-3">
                    <Link
                      href={`/billing/invoices/${invoice.id}`}
                      className="text-gold-300 hover:text-gold-200"
                    >
                      {invoice.number}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-muted-strong">
                    {invoice.issuedAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={invoice.status === 'paid' ? 'positive' : 'muted'}>
                      {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right text-cream">
                    {formatMinorUnits(invoice.totalMinor, invoice.currencyCode)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
