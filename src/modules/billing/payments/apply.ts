import { eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  invoices,
  paymentAttempts,
  paymentTransactions,
  subscriptionEvents,
  subscriptions,
  subscriptionPlans,
} from '@/server/db/schema';
import type { SubscriptionStatus } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { addInterval } from '../lifecycle';
import type { VerifiedTransaction } from './contract';

export type ApplyResult =
  { applied: true; subscriptionId: string; invoiceId: string } | { applied: false; reason: string };

/**
 * Applies a *provider-verified* transaction to the database.
 *
 * Every financial write happens in one transaction, guarded by `SELECT … FOR
 * UPDATE` on the attempt and unique provider transaction ids, so a duplicate
 * delivery or two concurrent webhooks cannot double-apply or double-extend a
 * subscription.
 */
export async function applyVerifiedTransaction(
  db: AppDatabase,
  input: {
    attemptId: string;
    transaction: VerifiedTransaction;
    now: Date;
    source: 'webhook' | 'reconcile';
    actorUserId?: string | null;
    ipHash?: string | null;
  },
): Promise<ApplyResult> {
  return db.transaction(async (tx) => {
    const [attempt] = await tx
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, input.attemptId))
      .for('update')
      .limit(1);

    if (!attempt) return { applied: false as const, reason: 'attempt_not_found' };
    if (attempt.status === 'succeeded')
      return { applied: false as const, reason: 'already_applied' };

    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, attempt.invoiceId))
      .limit(1);

    if (!invoice) return { applied: false as const, reason: 'invoice_not_found' };
    if (invoice.status === 'void' || invoice.status === 'uncollectible') {
      return { applied: false as const, reason: `invoice_${invoice.status}` };
    }

    const [subscription] = await tx
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, invoice.subscriptionId))
      .for('update')
      .limit(1);

    if (!subscription) return { applied: false as const, reason: 'subscription_not_found' };
    if (subscription.status === 'expired') {
      // Taking money for a subscription that already ended would grant nothing.
      // Refuse and leave the attempt for an operator to refund or re-issue.
      return { applied: false as const, reason: 'subscription_expired' };
    }

    if (input.transaction.amountMinor !== attempt.amountMinor) {
      return { applied: false as const, reason: 'amount_mismatch' };
    }
    if (input.transaction.currencyCode !== attempt.currencyCode) {
      return { applied: false as const, reason: 'currency_mismatch' };
    }

    const inserted = await tx
      .insert(paymentTransactions)
      .values({
        attemptId: attempt.id,
        provider: attempt.provider,
        providerTransactionId: input.transaction.providerTransactionId,
        amountMinor: input.transaction.amountMinor,
        currencyCode: input.transaction.currencyCode,
        status: 'succeeded',
        providerStatus: input.transaction.providerStatus,
        verifiedAt: input.now,
        metadata: { source: input.source, reference: attempt.providerReference },
        createdAt: input.now,
      })
      .onConflictDoNothing()
      .returning({ id: paymentTransactions.id });

    if (inserted.length === 0) {
      return { applied: false as const, reason: 'already_applied' };
    }

    await tx
      .update(paymentAttempts)
      .set({ status: 'succeeded', failureReason: null, updatedAt: input.now })
      .where(eq(paymentAttempts.id, attempt.id));

    if (invoice.status === 'open') {
      await tx
        .update(invoices)
        .set({ status: 'paid', paidAt: input.now })
        .where(eq(invoices.id, invoice.id));
    }

    // A renewal starts from the paid-through date when there is one, so paying
    // early never shortens the period the customer already bought. An upgrade or
    // interval switch starts a fresh period on the target plan instead.
    const targetPlanId =
      typeof attempt.metadata?.targetPlanId === 'string' ? attempt.metadata.targetPlanId : null;
    const targetInterval =
      attempt.metadata?.targetInterval === 'month' || attempt.metadata?.targetInterval === 'year'
        ? attempt.metadata.targetInterval
        : null;

    let planId = subscription.planId;
    let interval = subscription.interval;
    let priceMinor = subscription.priceMinor;
    let currencyCode = subscription.currencyCode;
    let periodStart = input.now;

    if (targetPlanId && targetInterval) {
      const [target] = await tx
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.id, targetPlanId))
        .limit(1);
      if (!target) return { applied: false as const, reason: 'target_plan_missing' };
      planId = target.id;
      interval = targetInterval;
      priceMinor =
        typeof attempt.metadata?.targetPriceMinor === 'number'
          ? attempt.metadata.targetPriceMinor
          : priceMinor;
      currencyCode =
        typeof attempt.metadata?.targetCurrencyCode === 'string'
          ? attempt.metadata.targetCurrencyCode
          : currencyCode;
    } else {
      if (subscription.currentPeriodEnd && subscription.currentPeriodEnd > input.now) {
        periodStart = subscription.currentPeriodEnd;
      }

      if (subscription.pendingPlanId) {
        const [pendingPlan] = await tx
          .select()
          .from(subscriptionPlans)
          .where(eq(subscriptionPlans.id, subscription.pendingPlanId))
          .limit(1);
        if (pendingPlan) {
          const pendingPrice =
            subscription.pendingInterval === 'year'
              ? pendingPlan.yearlyPriceMinor
              : pendingPlan.monthlyPriceMinor;
          planId = pendingPlan.id;
          interval = subscription.pendingInterval ?? subscription.interval;
          priceMinor = pendingPrice ?? priceMinor;
          currencyCode = pendingPlan.currencyCode ?? currencyCode;
        }
      }
    }

    await tx
      .update(subscriptions)
      .set({
        status: 'active',
        planId,
        interval,
        priceMinor,
        currencyCode,
        currentPeriodStart: periodStart,
        currentPeriodEnd: addInterval(periodStart, interval),
        pendingPlanId: null,
        pendingInterval: null,
        graceEndsAt: null,
        cancelledAt: null,
        cancelAtPeriodEnd: false,
        endedAt: null,
        updatedAt: input.now,
      })
      .where(eq(subscriptions.id, subscription.id));

    // An upgrade replaces the old subscription instead of running both.
    const supersedes =
      typeof attempt.metadata?.supersedesSubscriptionId === 'string'
        ? attempt.metadata.supersedesSubscriptionId
        : null;

    if (supersedes && supersedes !== subscription.id) {
      const [previous] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, supersedes))
        .for('update')
        .limit(1);
      if (previous && previous.status !== 'expired') {
        await tx
          .update(subscriptions)
          .set({
            status: 'expired',
            endedAt: input.now,
            cancelAtPeriodEnd: false,
            updatedAt: input.now,
          })
          .where(eq(subscriptions.id, previous.id));
        await tx.insert(subscriptionEvents).values({
          subscriptionId: previous.id,
          fromStatus: previous.status,
          toStatus: 'expired' satisfies SubscriptionStatus,
          reason: 'superseded_by_upgrade',
          actorType: 'system',
          metadata: { replacedBy: subscription.id },
          createdAt: input.now,
        });
      }
    }

    await tx.insert(subscriptionEvents).values({
      subscriptionId: subscription.id,
      fromStatus: subscription.status,
      toStatus: 'active',
      reason: input.source === 'webhook' ? 'payment_verified' : 'payment_reconciled',
      actorType: 'system',
      metadata: {
        invoiceId: invoice.id,
        providerTransactionId: input.transaction.providerTransactionId,
        amountMinor: input.transaction.amountMinor,
        currencyCode: input.transaction.currencyCode,
      },
      createdAt: input.now,
    });

    await recordAuditEvent(tx, {
      actorType: input.actorUserId ? 'user' : 'system',
      actorUserId: input.actorUserId ?? null,
      action: 'billing.payment.verified',
      entityType: 'invoice',
      entityId: invoice.id,
      organisationId: invoice.organisationId,
      metadata: {
        subscriptionId: subscription.id,
        amountMinor: input.transaction.amountMinor,
        currencyCode: input.transaction.currencyCode,
        provider: attempt.provider,
        reference: attempt.providerReference,
        source: input.source,
      },
      ipHash: input.ipHash ?? null,
    });

    return { applied: true as const, subscriptionId: subscription.id, invoiceId: invoice.id };
  });
}
