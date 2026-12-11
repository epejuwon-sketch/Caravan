import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import { loadScopedInvoice } from '@/modules/billing/access';
import { loadInvoiceDetail } from '@/modules/billing/invoices';
import { INVOICE_STATUS_LABELS, PAYMENT_ATTEMPT_STATUS_LABELS } from '@/modules/billing/labels';
import { loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Invoice' };
export const dynamic = 'force-dynamic';

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Invoices" />;
  if (viewer.status === 'anonymous') redirect(`/sign-in?next=/billing/invoices/${id}`);

  const db = getDb();
  const scoped = await loadScopedInvoice(db, viewer.context.actor, id);
  // Missing and forbidden look the same, so an id cannot be probed.
  if (!scoped) notFound();

  const detail = await loadInvoiceDetail(db, id);
  if (!detail) notFound();

  const { invoice } = detail;

  return (
    <div className="container-page max-w-3xl space-y-8 py-12">
      <header className="space-y-3">
        <Link href="/billing/invoices" className="text-xs text-gold-300 hover:text-gold-200">
          ← All invoices
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{invoice.number}</h1>
          <Badge variant={invoice.status === 'paid' ? 'positive' : 'muted'}>
            {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status}
          </Badge>
        </div>
        <p className="text-sm text-muted">
          Issued {invoice.issuedAt.toISOString().slice(0, 10)}
          {invoice.paidAt ? ` · Paid ${invoice.paidAt.toISOString().slice(0, 10)}` : ''}
        </p>
      </header>

      <FormSection title="Items">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Invoice line items</caption>
          <thead className="border-b border-line text-xs tracking-wide text-muted uppercase">
            <tr>
              <th scope="col" className="py-2">
                Description
              </th>
              <th scope="col" className="py-2 text-right">
                Quantity
              </th>
              <th scope="col" className="py-2 text-right">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {detail.items.map((item) => (
              <tr key={item.id} className="border-b border-line/60 last:border-0">
                <td className="py-3 text-cream">{item.description}</td>
                <td className="py-3 text-right text-muted-strong">{item.quantity}</td>
                <td className="py-3 text-right text-cream">
                  {formatMinorUnits(item.amountMinor, invoice.currencyCode)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="text-sm">
            <tr>
              <td className="pt-3 text-muted" colSpan={2}>
                Subtotal
              </td>
              <td className="pt-3 text-right text-cream">
                {formatMinorUnits(invoice.subtotalMinor, invoice.currencyCode)}
              </td>
            </tr>
            <tr>
              <td className="text-muted" colSpan={2}>
                Tax
              </td>
              <td className="text-right text-cream">
                {formatMinorUnits(invoice.taxMinor, invoice.currencyCode)}
              </td>
            </tr>
            <tr>
              <td className="pt-2 font-semibold text-cream" colSpan={2}>
                Total
              </td>
              <td className="pt-2 text-right font-semibold text-cream">
                {formatMinorUnits(invoice.totalMinor, invoice.currencyCode)}
              </td>
            </tr>
          </tfoot>
        </table>
      </FormSection>

      <FormSection
        title="Payment attempts"
        description="An attempt is what CARAVAN asked the provider to do. Only a verified transaction is a payment."
      >
        {detail.attempts.length === 0 ? (
          <p className="text-sm text-muted">No payment attempt was created for this invoice.</p>
        ) : (
          <ul className="space-y-3 text-sm">
            {detail.attempts.map((attempt) => (
              <li key={attempt.id} className="rounded-sm border border-line bg-ink-950/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-cream">{attempt.providerReference}</span>
                  <Badge variant={attempt.status === 'succeeded' ? 'positive' : 'muted'}>
                    {PAYMENT_ATTEMPT_STATUS_LABELS[attempt.status] ?? attempt.status}
                  </Badge>
                  <span className="text-xs text-muted">{attempt.provider}</span>
                </div>
                <p className="mt-2 text-xs text-muted">
                  {formatMinorUnits(attempt.amountMinor, attempt.currencyCode)} ·{' '}
                  {attempt.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC
                </p>
                {attempt.failureReason ? (
                  <p className="mt-2 text-xs text-red-300">{attempt.failureReason}</p>
                ) : null}
                {attempt.providerAuthorizationUrl ? (
                  <p className="mt-2 text-xs text-muted">
                    A provider checkout link was issued for this attempt.
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {detail.transactions.length > 0 ? (
          <div className="mt-5 space-y-2 text-sm">
            <p className="text-xs tracking-wide text-muted uppercase">Verified transactions</p>
            {detail.transactions.map((transaction) => (
              <p key={transaction.id} className="text-cream">
                {formatMinorUnits(transaction.amountMinor, transaction.currencyCode)} ·{' '}
                {transaction.providerStatus} · verified{' '}
                {transaction.verifiedAt.toISOString().slice(0, 10)}
              </p>
            ))}
          </div>
        ) : null}
      </FormSection>
    </div>
  );
}
