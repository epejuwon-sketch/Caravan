import type { BillingInterval, SubscriptionStatus } from "@/modules/database/schema";

/**
 * Subscription state machine and period arithmetic.
 *
 * Pure functions, kept out of the service so the rules can be tested and read
 * without a database. A status is terminal only when nothing can follow it.
 */
export const SUBSCRIPTION_TRANSITIONS: Record<
  SubscriptionStatus,
  readonly SubscriptionStatus[]
> = {
  pending: ["active", "trial", "cancelled"],
  trial: ["active", "past_due", "suspended", "cancelled", "expired"],
  active: ["past_due", "suspended", "cancelled", "expired"],
  past_due: ["active", "suspended", "cancelled", "expired"],
  suspended: ["active", "cancelled", "expired"],
  cancelled: [],
  expired: [],
};

export function canTransitionSubscription(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): boolean {
  return SUBSCRIPTION_TRANSITIONS[from].includes(to);
}

/**
 * Adds one billing period, clamping the day of month so 31 January renews on
 * the last day of February rather than sliding into March.
 */
export function addInterval(date: Date, interval: BillingInterval): Date {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  if (interval === "monthly") next.setUTCMonth(next.getUTCMonth() + 1);
  else next.setUTCFullYear(next.getUTCFullYear() + 1);
  const daysInMonth = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate();
  next.setUTCDate(Math.min(day, daysInMonth));
  return next;
}
