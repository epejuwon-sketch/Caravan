import type { BillingInterval, SubscriptionStatus } from '@/server/db/schema/enums';

/**
 * The subscription state machine.
 *
 * `cancelled` is not the same as `expired`: a cancelled subscription stops
 * renewing but keeps entitling until `currentPeriodEnd`. Only `expired` is
 * terminal, and a subscription never leaves it.
 */
export const SUBSCRIPTION_TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  pending: ['active', 'cancelled', 'expired'],
  trialing: ['active', 'past_due', 'cancelled', 'expired'],
  active: ['past_due', 'suspended', 'cancelled', 'expired'],
  past_due: ['active', 'suspended', 'cancelled', 'expired'],
  suspended: ['active', 'cancelled', 'expired'],
  cancelled: ['active', 'expired'],
  expired: [],
};

export function canTransition(from: SubscriptionStatus, to: SubscriptionStatus): boolean {
  if (from === to) return false;
  return SUBSCRIPTION_TRANSITIONS[from].includes(to);
}

export class SubscriptionTransitionError extends Error {
  constructor(from: SubscriptionStatus, to: SubscriptionStatus) {
    super(`A subscription cannot move from ${from} to ${to}.`);
    this.name = 'SubscriptionTransitionError';
  }
}

export function assertTransition(from: SubscriptionStatus, to: SubscriptionStatus): void {
  if (!canTransition(from, to)) throw new SubscriptionTransitionError(from, to);
}

export type EntitlementCheck = {
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
};

/**
 * Whether a subscription still grants its plan's entitlements right now.
 *
 * - `active` and `trialing` always do.
 * - `past_due` does until the grace period ends.
 * - `cancelled` does until the paid-through date, which is the whole point of
 *   cancelling at period end.
 * - `pending`, `suspended` and `expired` never do: a pending attempt is not a
 *   payment.
 */
export function isSubscriptionEntitled(subscription: EntitlementCheck, now: Date): boolean {
  switch (subscription.status) {
    case 'active':
    case 'trialing':
      // An active row still stops entitling at its paid-through date: the expiry
      // sweep is a convenience, not the thing that enforces the boundary.
      return (
        subscription.currentPeriodEnd === null ||
        now.getTime() < subscription.currentPeriodEnd.getTime()
      );
    case 'past_due':
      return (
        subscription.graceEndsAt !== null && now.getTime() <= subscription.graceEndsAt.getTime()
      );
    case 'cancelled':
      return (
        subscription.currentPeriodEnd !== null &&
        now.getTime() < subscription.currentPeriodEnd.getTime()
      );
    case 'pending':
    case 'suspended':
    case 'expired':
      return false;
  }
}

/** True when the subscription still occupies its owner's single live slot. */
export function isSubscriptionLive(status: SubscriptionStatus): boolean {
  return status !== 'expired';
}

/**
 * Adds one billing interval to a date, in UTC. Month-end dates clamp to the last
 * day of the target month (31 Jan + 1 month = 28/29 Feb).
 */
export function addInterval(from: Date, interval: BillingInterval): Date {
  const result = new Date(from.getTime());
  if (interval === 'year') {
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCFullYear(result.getUTCFullYear() + 1);
    result.setUTCDate(Math.min(day, daysInMonth(result)));
    return result;
  }

  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 1);
  result.setUTCDate(Math.min(day, daysInMonth(result)));
  return result;
}

function daysInMonth(date: Date): number {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

/** Human label for a billing interval. */
export function intervalLabel(interval: BillingInterval): string {
  return interval === 'year' ? 'year' : 'month';
}
