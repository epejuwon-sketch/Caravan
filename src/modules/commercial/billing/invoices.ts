import "server-only";

import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { withTransaction } from "@/modules/database/transactions";
import {
  invoiceLineItems,
  invoices,
  type Invoice,
  type InvoiceLineItem,
  type InvoiceLineKind,
  type InvoiceStatus,
  type PaymentProviderKey,
} from "@/modules/database/schema";

import {
  requireCommercialManager,
  resolveBillingSubject,
  type BillingSubject,
} from "../access";
import { MoneyError, assertMinor, multiplyMinor, sumMinor } from "../money";

/**
 * Invoice foundation.
 *
 * An invoice is a request for payment. It is never evidence that money moved:
 * `amount_paid_minor` changes only through `applyPayment`, which is called from
 * a verified provider event. References are internal (`CRV-…`) and every row
 * carries `is_tax_invoice = false`, because no tax treatment has been agreed.
 */

export interface InvoiceLineInput {
  readonly kind?: InvoiceLineKind;
  readonly description: string;
  readonly quantity: string;
  readonly unitAmountMinor: number;
}

export interface CreateInvoiceInput {
  readonly subscriptionId?: string | null;
  readonly planVersionId?: string | null;
  readonly priceId?: string | null;
  readonly organisationId?: string | null | undefined;
  /** Issues an invoice to another person; only a manager reaches this path. */
  readonly targetUserId?: string | null | undefined;
  readonly provider?: PaymentProviderKey | null;
  readonly providerReference?: string | null;
  readonly currencyCode: string;
  readonly lines: readonly InvoiceLineInput[];
  readonly taxMinor?: number;
  readonly dueAt?: Date | null;
  readonly notes?: string | null;
}

export interface InvoiceWithLines {
  readonly invoice: Invoice;
  readonly lines: readonly InvoiceLineItem[];
}

function referenceFor(now: Date): string {
  const period = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  return `CRV-${period}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

export async function createDraftInvoice(
  db: Database,
  actor: Actor,
  input: CreateInvoiceInput,
): Promise<InvoiceWithLines> {
  const manager = await requireCommercialManager(db, actor);
  const subject: BillingSubject = input.targetUserId
    ? {
        kind: "user",
        userId: input.targetUserId,
        organisationId: null,
        label: "Personal billing",
      }
    : input.organisationId
      ? {
          kind: "organisation",
          userId: null,
          organisationId: input.organisationId,
          label: "Organisation billing",
        }
      : await resolveBillingSubject(db, actor, { manage: true });
  if (input.lines.length === 0) {
    throw new AppError("An invoice needs at least one line.", { code: "BAD_REQUEST" });
  }

  let lines: Array<{
    position: number;
    kind: InvoiceLineKind;
    description: string;
    quantity: string;
    unitAmountMinor: number;
    amountMinor: number;
  }>;
  let subtotal: number;
  let tax: number;
  let total: number;
  try {
    lines = input.lines.map((line, index) => {
      const unit = assertMinor(line.unitAmountMinor, `line ${index + 1} amount`);
      const amount = multiplyMinor(unit, line.quantity);
      if (amount === 0) {
        throw new AppError("An invoice line cannot be zero.", {
          code: "BAD_REQUEST",
          details: { line: index + 1 },
        });
      }
      return {
        position: index,
        kind: line.kind ?? ("plan" as const),
        description: line.description.trim(),
        quantity: line.quantity,
        unitAmountMinor: unit,
        amountMinor: amount,
      };
    });
    subtotal = sumMinor(lines.map((line) => line.amountMinor));
    tax = assertMinor(input.taxMinor ?? 0, "tax");
    total = sumMinor([subtotal, tax]);
  } catch (error) {
    if (error instanceof MoneyError) {
      throw new AppError(error.message, { code: "BAD_REQUEST" });
    }
    throw error;
  }

  return withTransaction(db, async (tx) => {
    const [invoice] = await tx
      .insert(invoices)
      .values({
        reference: referenceFor(new Date()),
        ownerUserId: subject.userId,
        ownerOrganisationId: subject.organisationId,
        subscriptionId: input.subscriptionId ?? null,
        planVersionId: input.planVersionId ?? null,
        priceId: input.priceId ?? null,
        currencyCode: input.currencyCode.toUpperCase(),
        subtotalMinor: subtotal,
        taxMinor: tax,
        totalMinor: total,
        status: "draft",
        isTaxInvoice: false,
        dueAt: input.dueAt ?? null,
        notes: input.notes ?? null,
        provider: input.provider ?? null,
        providerReference: input.providerReference ?? null,
        createdByUserId: manager.userId,
      })
      .returning();
    if (!invoice)
      throw new AppError("Invoice insert returned no row.", { code: "INTERNAL" });

    const insertedLines = await tx
      .insert(invoiceLineItems)
      .values(lines.map((line) => ({ ...line, invoiceId: invoice.id })))
      .returning();

    await recordAuditEvent(tx, {
      eventType: "commercial.invoice.created",
      entityType: "invoice",
      entityId: invoice.id,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: {
        reference: invoice.reference,
        currencyCode: invoice.currencyCode,
        subtotalMinor: subtotal,
        taxMinor: tax,
        totalMinor: total,
        lineCount: insertedLines.length,
      },
    });
    return { invoice, lines: insertedLines };
  });
}

async function loadInvoice(db: Database, invoiceId: string): Promise<Invoice> {
  const invoice = await db.query.invoices.findFirst({
    where: eq(invoices.id, invoiceId),
  });
  if (!invoice) throw new AppError("Invoice not found.", { code: "NOT_FOUND" });
  return invoice;
}

export async function issueInvoice(
  db: Database,
  actor: Actor,
  invoiceId: string,
): Promise<Invoice> {
  const manager = await requireCommercialManager(db, actor);
  return withTransaction(db, async (tx) => {
    const invoice = await loadInvoice(tx, invoiceId);
    if (invoice.status !== "draft") {
      throw new AppError(`Cannot issue an invoice that is ${invoice.status}.`, {
        code: "CONFLICT",
      });
    }
    const now = new Date();
    const [updated] = await tx
      .update(invoices)
      .set({
        status: "issued",
        issuedAt: now,
        dueAt: invoice.dueAt ?? now,
        updatedAt: now,
      })
      .where(eq(invoices.id, invoiceId))
      .returning();
    if (!updated)
      throw new AppError("Invoice update returned no row.", { code: "INTERNAL" });
    await recordAuditEvent(tx, {
      eventType: "commercial.invoice.issued",
      entityType: "invoice",
      entityId: invoiceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: { fromStatus: invoice.status, toStatus: updated.status },
    });
    return updated;
  });
}

export async function voidInvoice(
  db: Database,
  actor: Actor,
  invoiceId: string,
  reason: string,
): Promise<Invoice> {
  const manager = await requireCommercialManager(db, actor);
  const note = reason.trim();
  if (note.length < 10) {
    throw new AppError("Give a reason of at least 10 characters.", {
      code: "BAD_REQUEST",
    });
  }
  return withTransaction(db, async (tx) => {
    const invoice = await loadInvoice(tx, invoiceId);
    if (invoice.status === "paid") {
      throw new AppError("A paid invoice cannot be voided; record a refund instead.", {
        code: "CONFLICT",
      });
    }
    const [updated] = await tx
      .update(invoices)
      .set({ status: "void", notes: note, updatedAt: new Date() })
      .where(eq(invoices.id, invoiceId))
      .returning();
    if (!updated)
      throw new AppError("Invoice update returned no row.", { code: "INTERNAL" });
    await recordAuditEvent(tx, {
      eventType: "commercial.invoice.voided",
      entityType: "invoice",
      entityId: invoiceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: { fromStatus: invoice.status, toStatus: updated.status, reason: note },
    });
    return updated;
  });
}

export interface ApplyPaymentInput {
  readonly invoiceId: string;
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly provider: PaymentProviderKey;
  readonly providerReference: string;
  readonly paidAt?: Date;
}

/**
 * Applies a verified payment to an invoice. Overpayment is refused rather than
 * silently kept, because a surplus would need a credit note that this stage does
 * not model.
 */
export async function applyPayment(
  db: Database,
  input: ApplyPaymentInput,
  executor: Database = db,
): Promise<Invoice> {
  const amount = assertMinor(input.amountMinor, "payment");
  if (amount === 0) {
    throw new AppError("A payment must be greater than zero.", { code: "BAD_REQUEST" });
  }
  return withTransaction(executor, async (tx) => {
    const invoice = await loadInvoice(tx, input.invoiceId);
    if (["void", "refunded"].includes(invoice.status)) {
      throw new AppError(`Cannot pay an invoice that is ${invoice.status}.`, {
        code: "CONFLICT",
      });
    }
    if (invoice.currencyCode !== input.currencyCode.toUpperCase()) {
      throw new AppError("The payment currency does not match the invoice.", {
        code: "CONFLICT",
        details: { expected: invoice.currencyCode, received: input.currencyCode },
      });
    }
    const paid = invoice.amountPaidMinor + amount;
    if (paid > invoice.totalMinor) {
      throw new AppError("The payment is larger than the invoice balance.", {
        code: "CONFLICT",
        details: {
          total: invoice.totalMinor,
          paid: invoice.amountPaidMinor,
          received: amount,
        },
      });
    }
    const settled = paid === invoice.totalMinor;
    const status: InvoiceStatus = settled ? "paid" : "partially_paid";
    const now = input.paidAt ?? new Date();
    const [updated] = await tx
      .update(invoices)
      .set({
        amountPaidMinor: paid,
        status,
        paidAt: settled ? now : invoice.paidAt,
        provider: input.provider,
        providerReference: input.providerReference,
        updatedAt: now,
      })
      .where(eq(invoices.id, invoice.id))
      .returning();
    if (!updated)
      throw new AppError("Invoice update returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "commercial.invoice.payment_applied",
      entityType: "invoice",
      entityId: invoice.id,
      actorType: "system",
      metadata: {
        fromStatus: invoice.status,
        toStatus: status,
        amountMinor: amount,
        amountPaidMinor: paid,
        totalMinor: invoice.totalMinor,
        provider: input.provider,
      },
    });
    return updated;
  });
}

export async function findInvoiceByProviderReference(
  db: Database,
  provider: PaymentProviderKey,
  providerReference: string,
): Promise<Invoice | null> {
  const rows = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.provider, provider),
        eq(invoices.providerReference, providerReference),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listInvoices(
  db: Database,
  actor: Actor,
  options: { readonly organisationId?: string | null | undefined } = {},
): Promise<readonly Invoice[]> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: options.organisationId,
  });
  return listInvoicesForSubject(db, subject);
}

export async function listInvoicesForSubject(
  db: Database,
  subject: BillingSubject,
): Promise<readonly Invoice[]> {
  const condition =
    subject.kind === "user"
      ? eq(invoices.ownerUserId, subject.userId!)
      : eq(invoices.ownerOrganisationId, subject.organisationId!);
  return db.select().from(invoices).where(condition).orderBy(desc(invoices.createdAt));
}

export async function getInvoice(
  db: Database,
  actor: Actor,
  invoiceId: string,
  options: { readonly organisationId?: string | null | undefined } = {},
): Promise<InvoiceWithLines> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: options.organisationId,
  });
  const invoice = await loadInvoice(db, invoiceId);
  const matches =
    subject.kind === "user"
      ? invoice.ownerUserId === subject.userId
      : invoice.ownerOrganisationId === subject.organisationId;
  if (!matches) throw new AppError("Invoice not found.", { code: "NOT_FOUND" });

  const lines = await db
    .select()
    .from(invoiceLineItems)
    .where(eq(invoiceLineItems.invoiceId, invoiceId))
    .orderBy(invoiceLineItems.position);
  return { invoice, lines };
}

const PAYABLE_STATUSES: readonly InvoiceStatus[] = [
  "issued",
  "open",
  "partially_paid",
  "overdue",
];

/** Invoices that could legitimately receive a payment. */
export function isPayableInvoice(status: InvoiceStatus): boolean {
  return PAYABLE_STATUSES.includes(status);
}
