import type { AppDatabase } from '@/server/db/types';
import type { BillingInterval } from '@/server/db/schema/enums';
import { canManageScope, loadScopedSubscription, type BillingScopeRef } from './access';
import { getEffectiveEntitlements } from './entitlements';
import { getPlanByCode, planRank, priceForInterval } from './plans';
import { resolvePaymentProvider } from './payments/config';

/**
 * Plan selection, carried from the public pricing page into the billing area.
 *
 * This module never trusts a price. It reads the plan row and the price for the
 * chosen interval from the database, and it resolves the current subscription
 * from the scope, so the review screen shows exactly what a checkout would
 * charge — or why a checkout cannot start.
 *
 * Nothing here activates a plan. `startCheckout` still requires a payment
 * provider and a verified payment before any entitlement changes.
 */

export type UpgradeBlockerCode =
  | 'organisation_required'
  | 'organisation_not_allowed'
  | 'forbidden'
  | 'downgrade'
  | 'pending_checkout'
  | 'already_on_plan';

export type UpgradeBlocker = { code: UpgradeBlockerCode; message: string };

export type UpgradePreview = {
  ok: true;
  plan: {
    code: string;
    name: string;
    description: string | null;
    requiresOrganisation: boolean;
    sortOrder: number;
  };
  interval: BillingInterval;
  /** The authoritative price for the chosen interval, or null when quoted. */
  price: { amountMinor: number; currencyCode: string } | null;
  current: {
    subscriptionId: string;
    planCode: string;
    planName: string;
    status: string;
    interval: BillingInterval;
    priceMinor: number;
    currencyCode: string;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
    /** True when the subscription is actually granting its entitlements now. */
    inForce: boolean;
  } | null;
  supersedesSubscriptionId: string | null;
  blockers: UpgradeBlocker[];
  payment: { configured: boolean; reason: string | null };
  /** What the confirm button can honestly do right now. */
  nextStep: 'checkout_ready' | 'payment_unavailable' | 'blocked' | 'contact_sales';
  /** Cheapest plan that grants more, for a downgrade or an unpriced plan. */
  alternative: string | null;
};

export type UpgradePreviewResult =
  UpgradePreview | { ok: false; code: 'unknown_plan' | 'forbidden'; message: string };

export async function previewUpgrade(
  db: AppDatabase,
  input: {
    actor: Parameters<typeof canManageScope>[0];
    scope: BillingScopeRef;
    planCode: string;
    interval: BillingInterval;
    now?: Date;
  },
): Promise<UpgradePreviewResult> {
  if (!canManageScope(input.actor, input.scope)) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'You do not have permission to change this subscription.',
    };
  }

  const plan = await getPlanByCode(db, input.planCode);
  if (!plan || !plan.isActive) {
    return { ok: false, code: 'unknown_plan', message: 'That plan is not available.' };
  }

  const price = priceForInterval(plan, input.interval);
  const existing = await loadScopedSubscription(db, input.scope);
  const blockers: UpgradeBlocker[] = [];

  if (plan.requiresOrganisation && input.scope.scope === 'user') {
    blockers.push({
      code: 'organisation_required',
      message: `${plan.name} is sold to organisations. Start it from the organisation that will hold it.`,
    });
  }
  if (!plan.requiresOrganisation && input.scope.scope === 'organisation') {
    blockers.push({
      code: 'organisation_not_allowed',
      message: `${plan.name} is a personal plan and cannot be held by an organisation.`,
    });
  }

  let current: UpgradePreview['current'] = null;
  let supersedes: string | null = null;

  if (existing) {
    const effective = await getEffectiveEntitlements(db, {
      ...(input.scope.scope === 'organisation'
        ? { organisationId: input.scope.organisationId }
        : { userId: input.scope.userId }),
      now: input.now,
    });

    current = {
      subscriptionId: existing.subscription.id,
      planCode: existing.plan.code,
      planName: existing.plan.name,
      status: existing.subscription.status,
      interval: existing.subscription.interval,
      priceMinor: existing.subscription.priceMinor,
      currencyCode: existing.subscription.currencyCode,
      currentPeriodEnd: existing.subscription.currentPeriodEnd,
      cancelAtPeriodEnd: existing.subscription.cancelAtPeriodEnd,
      inForce: effective.fromSubscription,
    };

    if (existing.subscription.status === 'pending') {
      blockers.push({
        code: 'pending_checkout',
        message:
          'A checkout for this account is already waiting for payment. Complete or abandon it before starting another.',
      });
    } else if (existing.subscription.status !== 'expired') {
      supersedes = existing.subscription.id;

      if (plan.id === existing.plan.id && input.interval === existing.subscription.interval) {
        blockers.push({
          code: 'already_on_plan',
          message: `This account is already on ${existing.plan.name} billed ${input.interval === 'year' ? 'yearly' : 'monthly'}. Renewing is done from the subscription page.`,
        });
      } else if (planRank(plan.code) < planRank(existing.plan.code)) {
        blockers.push({
          code: 'downgrade',
          message: `Moving from ${existing.plan.name} to ${plan.name} is a downgrade. Schedule it from the subscription page so it applies at the next renewal.`,
        });
      }
    }
  }

  // A blocked change carries no subscription to replace: the confirm form must
  // not be able to submit something the review screen already refused.
  if (blockers.length > 0) supersedes = null;

  const payment = resolvePaymentProvider(process.env);
  const paymentState: UpgradePreview['payment'] = {
    configured: payment.ok,
    reason: payment.ok ? null : payment.message,
  };

  const nextStep: UpgradePreview['nextStep'] =
    price === null
      ? 'contact_sales'
      : blockers.length > 0
        ? 'blocked'
        : payment.ok
          ? 'checkout_ready'
          : 'payment_unavailable';

  return {
    ok: true,
    plan: {
      code: plan.code,
      name: plan.name,
      description: plan.description,
      requiresOrganisation: plan.requiresOrganisation,
      sortOrder: plan.sortOrder,
    },
    interval: input.interval,
    price,
    current,
    supersedesSubscriptionId: supersedes,
    blockers,
    payment: paymentState,
    nextStep,
    alternative: blockers.some((b) => b.code === 'downgrade') ? (current?.planCode ?? null) : null,
  };
}
