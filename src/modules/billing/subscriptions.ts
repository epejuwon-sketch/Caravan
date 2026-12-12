import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { paymentAttempts, subscriptionEvents, subscriptions } from '@/server/db/schema';
import type { BillingInterval, SubscriptionStatus } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';
import { canManageScope, loadScopedSubscription, type BillingScopeRef } from './access';
import { createInvoice } from './invoices';
import { assertTransition, addInterval } from './lifecycle';
import { getPlanByCode, getPlanById, priceForInterval } from './plans';
import { resolvePaymentProvider } from './payments/config';
import type { PaymentProvider } from './payments/contract';

export type BillingFailureCode =
  | 'forbidden'
  | 'plan_not_available'
  | 'price_not_published'
  | 'already_subscribed'
  | 'payments_unavailable'
  | 'provider_error'
  | 'invalid_state'
  | 'payment_required'
  | 'pending_checkout';

export type CheckoutResult =
  | {
      ok: true;
      subscriptionId: string;
      invoiceId: string;
      attemptId: string;
      reference: string;
      authorizationUrl: string | null;
      sandbox: boolean;
      providerLabel: string;
    }
  | { ok: false; code: BillingFailureCode; message: string };

export type SubscriptionChangeResult =
  { ok: true; notice: string } | { ok: false; code: BillingFailureCode; message: string };

function generateReference(now: Date): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `CRV-${stamp}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

async function recordEvent(
  db: AppDatabase,
  input: {
    subscriptionId: string;
    fromStatus: SubscriptionStatus | null;
    toStatus: SubscriptionStatus;
    reason: string;
    actor: Actor | null;
    metadata?: Record<string, unknown>;
    now: Date;
  },
): Promise<void> {
  await db.insert(subscriptionEvents).values({
    subscriptionId: input.subscriptionId,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    reason: input.reason,
    actorType: input.actor ? 'user' : 'system',
    actorUserId: input.actor?.userId ?? null,
    metadata: input.metadata ?? {},
    createdAt: input.now,
  });
}

function failure(
  code: BillingFailureCode,
  message: string,
): { ok: false; code: BillingFailureCode; message: string } {
  return { ok: false, code, message };
}

/**
 * Starts a checkout for a plan.
 *
 * Order of operations matters: authorise, refuse when no provider is configured,
 * then create the pending subscription, invoice and attempt in one transaction,
 * and only then call the provider. Nothing in this path grants an entitlement —
 * only a verified payment does (see `payments/apply.ts`).
 */
export async function startCheckout(
  db: AppDatabase,
  input: {
    actor: Actor;
    scope: BillingScopeRef;
    planCode: string;
    interval: BillingInterval;
    email: string;
    callbackUrl: string;
    now: Date;
    /** Existing live subscription this purchase replaces (an upgrade). */
    supersedesSubscriptionId?: string | null;
    env?: Record<string, string | undefined>;
    /** Injected adapter, used by tests; defaults to the environment resolution. */
    provider?: PaymentProvider;
    ipHash?: string | null;
  },
): Promise<CheckoutResult> {
  if (!canManageScope(input.actor, input.scope)) {
    return failure('forbidden', 'You do not have permission to change this subscription.');
  }

  const plan = await getPlanByCode(db, input.planCode);
  if (!plan || !plan.isActive) {
    return failure('plan_not_available', 'That plan is not available.');
  }

  if (plan.requiresOrganisation && input.scope.scope !== 'organisation') {
    return failure('plan_not_available', 'That plan is sold to organisations, not individuals.');
  }

  const price = priceForInterval(plan, input.interval);
  if (!price) {
    return failure(
      'price_not_published',
      'This plan is quoted by our team rather than sold from the catalogue.',
    );
  }

  const resolved = input.provider
    ? {
        ok: true as const,
        provider: input.provider,
        mode: input.provider.mode,
        label: input.provider.label,
        stub: input.provider.name === 'stub',
      }
    : resolvePaymentProvider(input.env ?? process.env);

  if (!resolved.ok) {
    return failure('payments_unavailable', resolved.message);
  }

  const existing = await loadScopedSubscription(db, input.scope);
  let kind: 'new' | 'renewal' | 'upgrade' = 'new';
  let subscriptionId: string | null = null;

  if (existing && existing.subscription.status !== 'expired') {
    if (
      !input.supersedesSubscriptionId ||
      input.supersedesSubscriptionId !== existing.subscription.id
    ) {
      return failure(
        'already_subscribed',
        'This account already has a subscription. Change or cancel it first.',
      );
    }

    // A subscription still waiting for its first payment must not collect a
    // second invoice. The UI passes `supersedesSubscriptionId`, so this is the
    // path a double click or a reopened tab would otherwise take.
    if (existing.subscription.status === 'pending') {
      return failure(
        'pending_checkout',
        'A checkout for this account is already waiting for payment. Complete or abandon it before starting another.',
      );
    }

    subscriptionId = existing.subscription.id;
    if (plan.sortOrder > existing.plan.sortOrder) {
      kind = 'upgrade';
    } else if (plan.id === existing.plan.id) {
      kind = 'renewal';
    } else {
      return failure(
        'invalid_state',
        'A downgrade is scheduled from the subscription page and applies at the next renewal.',
      );
    }
  }

  const now = input.now;
  const reference = generateReference(now);

  // A renewal of the same plan and interval only extends the period (and applies
  // any scheduled downgrade). Anything else switches plan or interval on payment.
  const switchesPlan =
    kind !== 'new' && (kind === 'upgrade' || input.interval !== existing?.subscription.interval);

  const created = await db.transaction(async (tx) => {
    let createdSubscriptionId = subscriptionId;

    if (!createdSubscriptionId) {
      const [subscription] = await tx
        .insert(subscriptions)
        .values({
          scope: input.scope.scope,
          userId: input.scope.scope === 'user' ? input.scope.userId : null,
          organisationId: input.scope.scope === 'organisation' ? input.scope.organisationId : null,
          planId: plan.id,
          status: 'pending',
          interval: input.interval,
          currencyCode: price.currencyCode,
          priceMinor: price.amountMinor,
          createdByUserId: input.actor.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: subscriptions.id });

      if (!subscription) throw new Error('Subscription was not created.');
      createdSubscriptionId = subscription.id;
    }

    const subscription = { id: createdSubscriptionId };

    const invoice = await createInvoice(tx as unknown as AppDatabase, {
      subscriptionId: subscription.id,
      scope: input.scope,
      currencyCode: price.currencyCode,
      lines: [
        {
          description: `${plan.name} plan — ${input.interval === 'year' ? 'annual' : 'monthly'} subscription`,
          quantity: 1,
          unitAmountMinor: price.amountMinor,
        },
      ],
      issuedAt: now,
      dueAt: now,
      notes: 'Payment is required before the subscription becomes active.',
    });

    const [attempt] = await tx
      .insert(paymentAttempts)
      .values({
        invoiceId: invoice.invoiceId,
        provider: resolved.provider.name,
        providerReference: reference,
        amountMinor: price.amountMinor,
        currencyCode: price.currencyCode,
        status: 'pending',
        idempotencyKey: `checkout:${subscription.id}:${reference}`,
        initiatedByUserId: input.actor.userId,
        metadata: {
          planCode: plan.code,
          interval: input.interval,
          scope: input.scope.scope,
          supersedesSubscriptionId: input.supersedesSubscriptionId ?? null,
          // A renewal extends the current period; an upgrade or interval switch
          // starts a new period on the target plan once payment is verified.
          kind,
          targetPlanId: switchesPlan ? plan.id : null,
          targetInterval: switchesPlan ? input.interval : null,
          targetPriceMinor: switchesPlan ? price.amountMinor : null,
          targetCurrencyCode: switchesPlan ? price.currencyCode : null,
        },
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: paymentAttempts.id });

    if (!attempt) throw new Error('Payment attempt was not created.');

    await recordEvent(tx as unknown as AppDatabase, {
      subscriptionId: subscription.id,
      fromStatus: kind === 'new' ? null : 'active',
      toStatus: kind === 'new' ? 'pending' : 'active',
      reason:
        kind === 'new'
          ? 'checkout_started'
          : kind === 'upgrade'
            ? 'upgrade_checkout_started'
            : 'renewal_checkout_started',
      actor: input.actor,
      metadata: { planCode: plan.code, interval: input.interval, reference },
      now,
    });

    return { subscriptionId: subscription.id, invoiceId: invoice.invoiceId, attemptId: attempt.id };
  });

  const initialization = await resolved.provider.initializePayment({
    reference,
    amountMinor: price.amountMinor,
    currencyCode: price.currencyCode,
    email: input.email,
    callbackUrl: input.callbackUrl,
    metadata: {
      subscriptionId: created.subscriptionId,
      invoiceId: created.invoiceId,
      planCode: plan.code,
    },
  });

  if (!initialization.ok) {
    // The provider refused or was unreachable. Close the attempt honestly and
    // leave the subscription pending-but-doomed rather than pretending it is live.
    await db
      .update(paymentAttempts)
      .set({ status: 'failed', failureReason: initialization.message, updatedAt: now })
      .where(eq(paymentAttempts.id, created.attemptId));

    await db
      .update(subscriptions)
      .set({ status: 'expired', endedAt: now, updatedAt: now })
      .where(eq(subscriptions.id, created.subscriptionId));

    await recordEvent(db, {
      subscriptionId: created.subscriptionId,
      fromStatus: 'pending',
      toStatus: 'expired',
      reason: 'provider_unavailable',
      actor: null,
      metadata: { reference },
      now,
    });

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'billing.checkout.failed',
      entityType: 'subscription',
      entityId: created.subscriptionId,
      organisationId: input.scope.scope === 'organisation' ? input.scope.organisationId : null,
      metadata: { reference, code: initialization.code },
      ipHash: input.ipHash ?? null,
    });

    return failure('provider_error', initialization.message);
  }

  if (initialization.authorizationUrl) {
    await db
      .update(paymentAttempts)
      .set({ providerAuthorizationUrl: initialization.authorizationUrl, updatedAt: now })
      .where(eq(paymentAttempts.id, created.attemptId));
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'billing.checkout.started',
    entityType: 'subscription',
    entityId: created.subscriptionId,
    organisationId: input.scope.scope === 'organisation' ? input.scope.organisationId : null,
    metadata: {
      reference,
      planCode: plan.code,
      interval: input.interval,
      provider: resolved.provider.name,
      sandbox: resolved.mode === 'sandbox',
    },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    subscriptionId: created.subscriptionId,
    invoiceId: created.invoiceId,
    attemptId: created.attemptId,
    reference,
    authorizationUrl: initialization.authorizationUrl,
    sandbox: resolved.mode === 'sandbox',
    providerLabel: resolved.label,
  };
}

/**
 * Cancels at period end by default: the subscription keeps entitling until the
 * paid-through date. Immediate cancellation is only allowed for a subscription
 * that has not been paid for yet (pending), where there is nothing to keep.
 */
export async function cancelSubscription(
  db: AppDatabase,
  input: {
    actor: Actor;
    scope: BillingScopeRef;
    subscriptionId: string;
    immediately?: boolean;
    reason?: string;
    now: Date;
    ipHash?: string | null;
  },
): Promise<SubscriptionChangeResult> {
  if (!canManageScope(input.actor, input.scope)) {
    return failure('forbidden', 'You do not have permission to cancel this subscription.');
  }

  const [row] = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.id, input.subscriptionId),
        input.scope.scope === 'user'
          ? eq(subscriptions.userId, input.scope.userId)
          : eq(subscriptions.organisationId, input.scope.organisationId),
      ),
    )
    .limit(1);

  if (!row) return failure('invalid_state', 'That subscription was not found.');

  if (row.status === 'expired') {
    return failure('invalid_state', 'That subscription has already ended.');
  }

  const immediate = input.immediately === true;

  if (immediate && row.status !== 'pending') {
    return failure(
      'invalid_state',
      'A paid subscription can only be cancelled at the end of its billing period.',
    );
  }

  const now = input.now;

  if (immediate) {
    assertTransition(row.status, 'expired');
    await db.transaction(async (tx) => {
      await tx
        .update(subscriptions)
        .set({
          status: 'expired',
          cancelAtPeriodEnd: false,
          cancelledAt: now,
          endedAt: now,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, row.id));
      await recordEvent(tx as unknown as AppDatabase, {
        subscriptionId: row.id,
        fromStatus: row.status,
        toStatus: 'expired',
        reason: input.reason ?? 'cancelled_before_payment',
        actor: input.actor,
        now,
      });
    });
  } else {
    if (row.cancelAtPeriodEnd) {
      return { ok: true, notice: 'This subscription is already set to end at the period end.' };
    }
    await db.transaction(async (tx) => {
      await tx
        .update(subscriptions)
        .set({ cancelAtPeriodEnd: true, cancelledAt: now, updatedAt: now })
        .where(eq(subscriptions.id, row.id));
      await recordEvent(tx as unknown as AppDatabase, {
        subscriptionId: row.id,
        fromStatus: row.status,
        toStatus: row.status,
        reason: 'cancellation_scheduled',
        actor: input.actor,
        metadata: { paidThrough: row.currentPeriodEnd?.toISOString() ?? null },
        now,
      });
    });
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: immediate ? 'billing.subscription.cancelled' : 'billing.subscription.cancel_scheduled',
    entityType: 'subscription',
    entityId: row.id,
    organisationId: row.organisationId,
    metadata: { immediate, previousStatus: row.status },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    notice: immediate
      ? 'The pending subscription was cancelled. Nothing was charged.'
      : `Cancellation scheduled. Access continues until ${row.currentPeriodEnd?.toISOString().slice(0, 10) ?? 'the end of the paid period'}.`,
  };
}

/** Undoes a scheduled cancellation. Only meaningful while still entitling. */
export async function resumeSubscription(
  db: AppDatabase,
  input: {
    actor: Actor;
    scope: BillingScopeRef;
    subscriptionId: string;
    now: Date;
    ipHash?: string | null;
  },
): Promise<SubscriptionChangeResult> {
  if (!canManageScope(input.actor, input.scope)) {
    return failure('forbidden', 'You do not have permission to change this subscription.');
  }

  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.id, input.subscriptionId))
    .limit(1);

  if (!row) return failure('invalid_state', 'That subscription was not found.');
  if (
    input.scope.scope === 'user'
      ? row.userId !== input.scope.userId
      : row.organisationId !== input.scope.organisationId
  ) {
    return failure('invalid_state', 'That subscription was not found.');
  }
  if (!row.cancelAtPeriodEnd) {
    return { ok: true, notice: 'This subscription is not scheduled to end.' };
  }
  if (row.status === 'expired') {
    return failure('invalid_state', 'That subscription has already ended.');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: false, cancelledAt: null, updatedAt: input.now })
      .where(eq(subscriptions.id, row.id));
    await recordEvent(tx as unknown as AppDatabase, {
      subscriptionId: row.id,
      fromStatus: row.status,
      toStatus: row.status,
      reason: 'cancellation_reverted',
      actor: input.actor,
      now: input.now,
    });
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'billing.subscription.cancellation_reverted',
    entityType: 'subscription',
    entityId: row.id,
    organisationId: row.organisationId,
    metadata: {},
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, notice: 'Cancellation reverted. The subscription will renew as normal.' };
}

/**
 * Plan changes follow two rules:
 * - a downgrade (or same-price switch) is scheduled for the next renewal;
 * - an upgrade needs a new payment, so the caller is sent to checkout.
 */
export async function requestPlanChange(
  db: AppDatabase,
  input: {
    actor: Actor;
    scope: BillingScopeRef;
    subscriptionId: string;
    planCode: string;
    interval: BillingInterval;
    now: Date;
    ipHash?: string | null;
  },
): Promise<SubscriptionChangeResult> {
  if (!canManageScope(input.actor, input.scope)) {
    return failure('forbidden', 'You do not have permission to change this subscription.');
  }

  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.id, input.subscriptionId))
    .limit(1);

  if (!row || row.status === 'expired' || row.status === 'pending') {
    return failure('invalid_state', 'There is no active subscription to change.');
  }

  const target = await getPlanByCode(db, input.planCode);
  if (!target || !target.isActive) {
    return failure('plan_not_available', 'That plan is not available.');
  }
  if (target.requiresOrganisation && input.scope.scope !== 'organisation') {
    return failure('plan_not_available', 'That plan is sold to organisations, not individuals.');
  }

  const targetPrice = priceForInterval(target, input.interval);
  if (!targetPrice) {
    return failure('price_not_published', 'That plan is quoted by our team rather than sold here.');
  }

  const currentPlan = await getPlanById(db, row.planId);

  if (currentPlan && currentPlan.id === target.id && row.interval === input.interval) {
    return { ok: true, notice: 'This subscription is already on that plan.' };
  }

  // A move to a higher-ranked plan is an upgrade: it needs a fresh payment, so it
  // goes through checkout (which supersedes the current subscription).
  if (currentPlan && target.sortOrder > currentPlan.sortOrder) {
    return failure(
      'payment_required',
      'Upgrades start a new checkout so the new plan is paid for before it applies.',
    );
  }

  await db.transaction(async (tx) => {
    await tx
      .update(subscriptions)
      .set({
        pendingPlanId: target.id,
        pendingInterval: input.interval,
        updatedAt: input.now,
      })
      .where(eq(subscriptions.id, row.id));
    await recordEvent(tx as unknown as AppDatabase, {
      subscriptionId: row.id,
      fromStatus: row.status,
      toStatus: row.status,
      reason: 'plan_change_scheduled',
      actor: input.actor,
      metadata: { toPlanCode: target.code, interval: input.interval },
      now: input.now,
    });
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'billing.subscription.plan_change_scheduled',
    entityType: 'subscription',
    entityId: row.id,
    organisationId: row.organisationId,
    metadata: {
      fromPlanCode: currentPlan?.code ?? null,
      toPlanCode: target.code,
      interval: input.interval,
    },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    notice: `Change scheduled. ${target.name} applies from the next billing period.`,
  };
}

export function periodFor(start: Date, interval: BillingInterval): { start: Date; end: Date } {
  return { start, end: addInterval(start, interval) };
}
