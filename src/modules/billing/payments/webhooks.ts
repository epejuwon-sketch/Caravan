import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { paymentAttempts, paymentWebhookEvents } from '@/server/db/schema';
import { recordAuditEvent } from '@/modules/audit/audit';
import { applyVerifiedTransaction } from './apply';
import type { PaymentProvider, WebhookHeaders } from './contract';

export type WebhookOutcome =
  | { status: 'processed'; subscriptionId: string | null; invoiceId: string | null }
  | { status: 'duplicate'; reason: string }
  | { status: 'ignored'; reason: string }
  | { status: 'rejected'; reason: string };

function payloadHash(rawBody: string): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

/**
 * The webhook pipeline.
 *
 * 1. Verify the signature over the raw body (the adapter refuses before JSON is trusted).
 * 2. Insert the event under a unique (provider, event id) key — a replay conflicts.
 * 3. Resolve the internal attempt by reference.
 * 4. Re-verify the transaction with the provider: the event is an address, not proof.
 * 5. Confirm amount, currency and reference against the stored attempt.
 * 6. Apply the state change in one transaction.
 *
 * A webhook never grants access on its own say-so, and a failure at any step
 * leaves the subscription exactly where it was.
 */
export async function processPaymentWebhook(
  db: AppDatabase,
  input: {
    provider: PaymentProvider;
    headers: WebhookHeaders;
    rawBody: string;
    now: Date;
  },
): Promise<WebhookOutcome> {
  const { provider, headers, rawBody, now } = input;
  const hash = payloadHash(rawBody);
  const parsed = provider.parseWebhook(headers, rawBody, now);

  if (!parsed.ok) {
    // Record the rejection under a payload-derived id so repeated deliveries of
    // the same bad payload do not multiply. No financial state is touched.
    await db
      .insert(paymentWebhookEvents)
      .values({
        provider: provider.name,
        providerEventId: `invalid:${hash.slice(0, 32)}`,
        eventType: 'unverified',
        signatureValid: false,
        payloadHash: hash,
        status: 'rejected',
        reason: parsed.reason,
        receivedAt: now,
        processedAt: now,
      })
      .onConflictDoNothing();

    await recordAuditEvent(db, {
      actorType: 'integration',
      action: 'billing.webhook.rejected',
      entityType: 'payment_webhook',
      entityId: null,
      metadata: { provider: provider.name, reason: parsed.reason },
    });

    return { status: 'rejected', reason: parsed.reason };
  }

  const event = parsed.event;

  const inserted = await db
    .insert(paymentWebhookEvents)
    .values({
      provider: provider.name,
      providerEventId: event.eventId,
      eventType: event.eventType,
      signatureValid: true,
      payloadHash: hash,
      status: 'received',
      receivedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: paymentWebhookEvents.id });

  if (inserted.length === 0) {
    return { status: 'duplicate', reason: 'event_already_received' };
  }

  const eventRowId = inserted[0]?.id ?? null;

  async function finish(
    status: 'processed' | 'ignored' | 'rejected',
    reason: string | null,
  ): Promise<void> {
    if (!eventRowId) return;
    await db
      .update(paymentWebhookEvents)
      .set({ status, reason, processedAt: now })
      .where(eq(paymentWebhookEvents.id, eventRowId));
  }

  if (!event.reference) {
    await finish('ignored', 'missing_reference');
    return { status: 'ignored', reason: 'missing_reference' };
  }

  const [attempt] = await db
    .select()
    .from(paymentAttempts)
    .where(
      and(
        eq(paymentAttempts.provider, provider.name),
        eq(paymentAttempts.providerReference, event.reference),
      ),
    )
    .limit(1);

  if (!attempt) {
    await finish('ignored', 'unknown_reference');
    return { status: 'ignored', reason: 'unknown_reference' };
  }

  // The provider is the authority on whether money moved. If it cannot answer,
  // the event is rejected: an outage must never create a payment.
  const verification = await provider.verifyPayment(event.reference);
  if (!verification.ok) {
    await finish('rejected', verification.code);
    return { status: 'rejected', reason: verification.code };
  }

  const transaction = verification.transaction;

  if (transaction.status !== 'success') {
    await finish('ignored', `provider_status_${transaction.status}`);
    return { status: 'ignored', reason: `provider_status_${transaction.status}` };
  }

  if (transaction.reference !== attempt.providerReference) {
    await finish('rejected', 'reference_mismatch');
    return { status: 'rejected', reason: 'reference_mismatch' };
  }
  if (transaction.amountMinor !== attempt.amountMinor) {
    await finish('rejected', 'amount_mismatch');
    return { status: 'rejected', reason: 'amount_mismatch' };
  }
  if (transaction.currencyCode !== attempt.currencyCode) {
    await finish('rejected', 'currency_mismatch');
    return { status: 'rejected', reason: 'currency_mismatch' };
  }
  if (!transaction.providerTransactionId) {
    await finish('rejected', 'missing_transaction_id');
    return { status: 'rejected', reason: 'missing_transaction_id' };
  }

  try {
    const applied = await applyVerifiedTransaction(db, {
      attemptId: attempt.id,
      transaction,
      now,
      source: 'webhook',
    });

    if (!applied.applied) {
      // `already_applied` is a success from the caller's point of view: the money
      // is recorded once. Anything else means the event was not applied.
      const benign = applied.reason === 'already_applied';
      await finish(benign ? 'processed' : 'rejected', applied.reason);
      return benign
        ? { status: 'processed', subscriptionId: null, invoiceId: attempt.invoiceId }
        : { status: 'rejected', reason: applied.reason };
    }

    await finish('processed', null);
    return {
      status: 'processed',
      subscriptionId: applied.subscriptionId,
      invoiceId: applied.invoiceId,
    };
  } catch {
    await finish('rejected', 'apply_failed');
    return { status: 'rejected', reason: 'apply_failed' };
  }
}

/**
 * Server-side reconciliation, used by the checkout return page and by an
 * operator's "check payment" action. The browser is never trusted: the reference
 * is looked up locally and the transaction is re-verified with the provider.
 */
export async function reconcilePaymentAttempt(
  db: AppDatabase,
  input: {
    provider: PaymentProvider;
    reference: string;
    now: Date;
    actorUserId?: string | null;
    ipHash?: string | null;
  },
): Promise<{ status: 'paid' | 'pending' | 'failed' | 'unknown'; reason?: string }> {
  const [attempt] = await db
    .select()
    .from(paymentAttempts)
    .where(
      and(
        eq(paymentAttempts.provider, input.provider.name),
        eq(paymentAttempts.providerReference, input.reference),
      ),
    )
    .limit(1);

  if (!attempt) return { status: 'unknown', reason: 'unknown_reference' };
  if (attempt.status === 'succeeded') return { status: 'paid' };

  const verification = await input.provider.verifyPayment(input.reference);
  if (!verification.ok) return { status: 'pending', reason: verification.code };

  const transaction = verification.transaction;
  if (transaction.status === 'failed' || transaction.status === 'reversed') {
    return { status: 'failed', reason: `provider_status_${transaction.status}` };
  }
  if (transaction.status !== 'success') return { status: 'pending' };

  if (
    transaction.amountMinor !== attempt.amountMinor ||
    transaction.currencyCode !== attempt.currencyCode ||
    transaction.reference !== attempt.providerReference
  ) {
    return { status: 'failed', reason: 'mismatch' };
  }

  const applied = await applyVerifiedTransaction(db, {
    attemptId: attempt.id,
    transaction,
    now: input.now,
    source: 'reconcile',
    actorUserId: input.actorUserId ?? null,
    ipHash: input.ipHash ?? null,
  });

  if (applied.applied || applied.reason === 'already_applied') {
    return { status: 'paid' };
  }

  return { status: 'failed', reason: applied.reason };
}
