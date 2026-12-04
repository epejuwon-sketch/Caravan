import "server-only";

import { and, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  invoices,
  paymentEvents,
  subscriptions,
  type PaymentProviderKey,
} from "@/modules/database/schema";
import { withTransaction } from "@/modules/database/transactions";

import { getProviderAdapter, type PaymentProviderAdapter } from "../providers";
import { sha256Hex } from "../providers/crypto";
import { activateSubscriptionFromPayment } from "../subscriptions";
import { applyPayment, isPayableInvoice } from "./invoices";

/**
 * Webhook processing.
 *
 * The order is deliberate: verify the signature, parse, claim the event with a
 * unique `(provider, provider_event_id)`, and only then change anything. A
 * webhook that fails verification is recorded and refused; one delivered twice
 * is reported as a duplicate and changes nothing the second time.
 */

export interface WebhookResult {
  readonly status: "processed" | "ignored" | "duplicate";
  readonly subscriptionId?: string | null;
  readonly invoiceId?: string | null;
}

export interface WebhookDependencies {
  readonly adapter?: PaymentProviderAdapter;
}

export async function handlePaymentWebhook(
  db: Database,
  provider: PaymentProviderKey,
  rawBody: string,
  headers: Headers,
  deps: WebhookDependencies = {},
): Promise<WebhookResult> {
  const adapter = deps.adapter ?? getProviderAdapter(provider);
  const payloadHash = sha256Hex(rawBody);

  if (!adapter.verifyWebhookSignature(rawBody, headers)) {
    await db
      .insert(paymentEvents)
      .values({
        provider,
        providerEventId: `invalid:${payloadHash.slice(0, 40)}`,
        eventType: "invalid_signature",
        status: "failed",
        signatureValid: false,
        payloadSha256: payloadHash,
        error: "Signature verification failed.",
      })
      .onConflictDoNothing();
    throw new AppError("Invalid webhook signature.", { code: "FORBIDDEN" });
  }

  let event: ReturnType<PaymentProviderAdapter["parseWebhook"]>;
  try {
    event = adapter.parseWebhook(rawBody);
  } catch (error) {
    await db
      .insert(paymentEvents)
      .values({
        provider,
        providerEventId: `unparseable:${payloadHash.slice(0, 40)}`,
        eventType: "unparseable",
        status: "failed",
        signatureValid: true,
        payloadSha256: payloadHash,
        error: "The webhook body could not be parsed.",
      })
      .onConflictDoNothing();
    throw error;
  }

  const [claimed] = await db
    .insert(paymentEvents)
    .values({
      provider,
      providerEventId: event.providerEventId,
      eventType: event.rawType,
      status: "received",
      signatureValid: true,
      payloadSha256: payloadHash,
      amountMinor: event.amountMinor,
      currencyCode: event.currencyCode,
    })
    .onConflictDoNothing({
      target: [paymentEvents.provider, paymentEvents.providerEventId],
    })
    .returning();

  if (!claimed) return { status: "duplicate" };

  if (event.type === "ignored") {
    await finish(db, claimed.id, {
      status: "ignored",
      error: "Event type is not actionable.",
    });
    return { status: "ignored" };
  }

  if (event.type === "payment_failed") {
    await finish(db, claimed.id, {
      status: "failed",
      error: "Provider reported a failure.",
    });
    return { status: "ignored" };
  }

  if (!event.reference || event.amountMinor === null || !event.currencyCode) {
    await finish(db, claimed.id, {
      status: "failed",
      error: "Payment event is missing its reference, amount or currency.",
    });
    throw new AppError("The payment event is incomplete.", { code: "BAD_REQUEST" });
  }

  const [subscription] = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.provider, provider),
        eq(subscriptions.providerReference, event.reference),
      ),
    )
    .limit(1);

  if (!subscription) {
    await finish(db, claimed.id, {
      status: "failed",
      error: "No subscription matches this payment reference.",
    });
    throw new AppError("No subscription matches this payment reference.", {
      code: "NOT_FOUND",
    });
  }

  const wasPending = subscription.status === "pending";

  try {
    const { activated, invoice } = await withTransaction(db, async (tx) => {
      const subscription = await activateSubscriptionFromPayment(
        tx,
        {
          provider,
          reference: event.reference!,
          amountMinor: event.amountMinor!,
          currencyCode: event.currencyCode!,
        },
        tx,
      );
      const paidInvoice = wasPending
        ? await applyInvoicePaymentIfPresent(tx, {
            subscriptionId: subscription.id,
            provider,
            providerReference: event.reference!,
            amountMinor: event.amountMinor!,
            currencyCode: event.currencyCode!,
          })
        : null;
      await finish(tx, claimed.id, {
        status: "processed",
        subscriptionId: subscription.id,
        invoiceId: paidInvoice?.id ?? null,
      });
      return { activated: subscription, invoice: paidInvoice };
    });
    await recordAuditEvent(db, {
      eventType: "commercial.payment.processed",
      entityType: "payment_event",
      entityId: claimed.id,
      actorType: "system",
      metadata: {
        provider,
        providerEventId: event.providerEventId,
        subscriptionId: activated.id,
        invoiceId: invoice?.id ?? null,
        amountMinor: event.amountMinor,
        currencyCode: event.currencyCode,
      },
    });
    return {
      status: "processed",
      subscriptionId: activated.id,
      invoiceId: invoice?.id ?? null,
    };
  } catch (error) {
    await finish(db, claimed.id, {
      status: "failed",
      error: truncate(error instanceof Error ? error.message : "Unknown failure"),
    });
    throw error;
  }
}

async function finish(
  db: Database,
  paymentEventId: string,
  input: {
    status: "processed" | "ignored" | "failed";
    subscriptionId?: string | null;
    invoiceId?: string | null;
    error?: string | null;
  },
): Promise<void> {
  await db
    .update(paymentEvents)
    .set({
      status: input.status,
      processedAt: new Date(),
      subscriptionId: input.subscriptionId ?? null,
      invoiceId: input.invoiceId ?? null,
      error: input.error ?? null,
    })
    .where(eq(paymentEvents.id, paymentEventId));
}

async function applyInvoicePaymentIfPresent(
  db: Database,
  input: {
    subscriptionId: string;
    provider: PaymentProviderKey;
    providerReference: string;
    amountMinor: number;
    currencyCode: string;
  },
): Promise<{ id: string } | null> {
  const rows = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.subscriptionId, input.subscriptionId),
        eq(invoices.provider, input.provider),
        eq(invoices.providerReference, input.providerReference),
      ),
    )
    .limit(1);
  const invoice = rows[0];
  if (!invoice || !isPayableInvoice(invoice.status)) return null;
  const updated = await applyPayment(db, {
    invoiceId: invoice.id,
    amountMinor: input.amountMinor,
    currencyCode: input.currencyCode,
    provider: input.provider,
    providerReference: input.providerReference,
  });
  return { id: updated.id };
}

function truncate(message: string): string {
  return message.length > 480 ? `${message.slice(0, 477)}...` : message;
}
