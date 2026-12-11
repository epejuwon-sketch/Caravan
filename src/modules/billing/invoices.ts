import { randomBytes } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  invoiceLineItems,
  invoices,
  paymentAttempts,
  paymentTransactions,
  subscriptions,
} from '@/server/db/schema';
import { sumMinorUnits } from '@/lib/money';
import type { BillingScopeRef } from './access';

export type InvoiceLineInput = {
  description: string;
  quantity: number;
  unitAmountMinor: number;
};

/** Invoice numbers are opaque and unique; they carry no customer information. */
export function buildInvoiceNumber(now: Date): string {
  const period = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `CRV-${period}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

export function lineAmount(line: InvoiceLineInput): number {
  return line.unitAmountMinor * line.quantity;
}

export function invoiceTotals(lines: readonly InvoiceLineInput[]): {
  subtotalMinor: number;
  totalMinor: number;
} {
  const subtotalMinor = sumMinorUnits(lines.map(lineAmount));
  // No tax rule is configured for CARAVAN yet; the column exists so a rate can be
  // applied later without a migration.
  return { subtotalMinor, totalMinor: subtotalMinor };
}

/**
 * Creates an open invoice for a subscription. Totals are computed from the line
 * items and written once; nothing recalculates them from the plan afterwards.
 */
export async function createInvoice(
  db: AppDatabase,
  input: {
    subscriptionId: string;
    scope: BillingScopeRef;
    currencyCode: string;
    lines: readonly InvoiceLineInput[];
    periodStart?: Date | null;
    periodEnd?: Date | null;
    issuedAt: Date;
    dueAt?: Date | null;
    notes?: string | null;
  },
): Promise<{ invoiceId: string; number: string; totalMinor: number }> {
  const totals = invoiceTotals(input.lines);
  if (totals.totalMinor <= 0) {
    throw new Error('An invoice must have a positive total.');
  }

  return db.transaction(async (tx) => {
    const [invoice] = await tx
      .insert(invoices)
      .values({
        number: buildInvoiceNumber(input.issuedAt),
        subscriptionId: input.subscriptionId,
        userId: input.scope.scope === 'user' ? input.scope.userId : null,
        organisationId: input.scope.scope === 'organisation' ? input.scope.organisationId : null,
        status: 'open',
        currencyCode: input.currencyCode,
        subtotalMinor: totals.subtotalMinor,
        taxMinor: 0,
        totalMinor: totals.totalMinor,
        periodStart: input.periodStart ?? null,
        periodEnd: input.periodEnd ?? null,
        issuedAt: input.issuedAt,
        dueAt: input.dueAt ?? null,
        notes: input.notes ?? null,
      })
      .returning({ id: invoices.id, number: invoices.number });

    if (!invoice) throw new Error('Invoice was not created.');

    await tx.insert(invoiceLineItems).values(
      input.lines.map((line, index) => ({
        invoiceId: invoice.id,
        description: line.description,
        quantity: line.quantity,
        unitAmountMinor: line.unitAmountMinor,
        amountMinor: lineAmount(line),
        sortOrder: index,
      })),
    );

    return { invoiceId: invoice.id, number: invoice.number, totalMinor: totals.totalMinor };
  });
}

export type InvoiceDetail = {
  invoice: typeof invoices.$inferSelect;
  items: (typeof invoiceLineItems.$inferSelect)[];
  attempts: (typeof paymentAttempts.$inferSelect)[];
  transactions: (typeof paymentTransactions.$inferSelect)[];
  subscription: typeof subscriptions.$inferSelect | null;
};

/** Full invoice record. The caller must already have checked scope access. */
export async function loadInvoiceDetail(
  db: AppDatabase,
  invoiceId: string,
): Promise<InvoiceDetail | null> {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  if (!invoice) return null;

  const [items, attempts, subscription] = await Promise.all([
    db
      .select()
      .from(invoiceLineItems)
      .where(eq(invoiceLineItems.invoiceId, invoiceId))
      .orderBy(invoiceLineItems.sortOrder),
    db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.invoiceId, invoiceId))
      .orderBy(paymentAttempts.createdAt),
    db.select().from(subscriptions).where(eq(subscriptions.id, invoice.subscriptionId)).limit(1),
  ]);

  const attemptIds = attempts.map((attempt) => attempt.id);
  const transactions =
    attemptIds.length === 0
      ? []
      : await db
          .select()
          .from(paymentTransactions)
          .where(inArray(paymentTransactions.attemptId, attemptIds))
          .orderBy(paymentTransactions.verifiedAt);

  return {
    invoice,
    items,
    attempts,
    transactions,
    subscription: subscription[0] ?? null,
  };
}

/** Marks an open invoice paid. Idempotent: a paid invoice is left untouched. */
export async function markInvoicePaid(
  db: AppDatabase,
  invoiceId: string,
  paidAt: Date,
): Promise<boolean> {
  const result = await db
    .update(invoices)
    .set({ status: 'paid', paidAt })
    .where(sql`${invoices.id} = ${invoiceId} and ${invoices.status} = 'open'`)
    .returning({ id: invoices.id });
  return result.length > 0;
}

export async function voidInvoice(db: AppDatabase, invoiceId: string, now: Date): Promise<void> {
  await db
    .update(invoices)
    .set({ status: 'void', voidedAt: now })
    .where(sql`${invoices.id} = ${invoiceId} and ${invoices.status} = 'open'`);
}
