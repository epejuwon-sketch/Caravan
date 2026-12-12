import { and, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { subscriptionPlans, subscriptions } from '@/server/db/schema';
import type { SubscriptionStatus } from '@/server/db/schema/enums';
import { isSubscriptionEntitled } from './lifecycle';
import { PLAN_CATALOGUE, planEntitlements, type PlanLimitSet } from './plans';

export type EffectivePlan = {
  planId: string;
  code: string;
  tier: string;
  name: string;
  description: string | null;
  /** Where the plan came from. `default` means no subscription is in force. */
  source: 'subscription' | 'default';
  subscriptionId: string | null;
  status: SubscriptionStatus | null;
  interval: 'month' | 'year' | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  priceMinor: number | null;
  currencyCode: string | null;
};

export type EffectiveEntitlements = {
  plan: EffectivePlan;
  entitlements: readonly string[];
  limits: PlanLimitSet;
  /** False when the plan comes from the free default rather than a purchase. */
  fromSubscription: boolean;
};

/**
 * The single authoritative entitlement resolver.
 *
 * Paid access is derived from a *subscription row in an entitled state*, never
 * from the plan catalogue, a cookie, a query parameter or a browser redirect. If
 * nothing qualifies, the caller gets the free plan's entitlements.
 */
export async function getEffectiveEntitlements(
  db: AppDatabase,
  input: {
    userId?: string | null;
    organisationId?: string | null;
    now?: Date;
  },
): Promise<EffectiveEntitlements> {
  const now = input.now ?? new Date();
  const [freePlan] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, 'free'))
    .limit(1);

  if (!freePlan) {
    // Seeding guarantees this row; a missing one must not silently grant paid
    // entitlements, so the fallback is an empty set.
    return {
      plan: {
        planId: '',
        code: 'free',
        tier: 'free',
        name: 'Free',
        description: null,
        source: 'default',
        subscriptionId: null,
        status: null,
        interval: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        priceMinor: null,
        currencyCode: null,
      },
      entitlements: [],
      limits: {},
      fromSubscription: false,
    };
  }

  const freeResult: EffectiveEntitlements = {
    plan: {
      planId: freePlan.id,
      code: freePlan.code,
      tier: freePlan.tier,
      name: freePlan.name,
      description: freePlan.description,
      source: 'default',
      subscriptionId: null,
      status: null,
      interval: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      priceMinor: freePlan.monthlyPriceMinor,
      currencyCode: freePlan.currencyCode,
    },
    entitlements: planEntitlements(freePlan),
    limits: (freePlan.limits ?? {}) as PlanLimitSet,
    fromSubscription: false,
  };

  const scopeFilter = input.organisationId
    ? and(
        eq(subscriptions.scope, 'organisation'),
        eq(subscriptions.organisationId, input.organisationId),
      )
    : input.userId
      ? and(eq(subscriptions.scope, 'user'), eq(subscriptions.userId, input.userId))
      : null;

  if (!scopeFilter) return freeResult;

  const [row] = await db
    .select({ subscription: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(scopeFilter)
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);

  if (!row) return freeResult;

  const entitled = isSubscriptionEntitled(
    {
      status: row.subscription.status,
      currentPeriodEnd: row.subscription.currentPeriodEnd,
      graceEndsAt: row.subscription.graceEndsAt,
    },
    now,
  );

  if (!entitled) return freeResult;

  return {
    plan: {
      planId: row.plan.id,
      code: row.plan.code,
      tier: row.plan.tier,
      name: row.plan.name,
      description: row.plan.description,
      source: 'subscription',
      subscriptionId: row.subscription.id,
      status: row.subscription.status,
      interval: row.subscription.interval,
      currentPeriodStart: row.subscription.currentPeriodStart,
      currentPeriodEnd: row.subscription.currentPeriodEnd,
      cancelAtPeriodEnd: row.subscription.cancelAtPeriodEnd,
      priceMinor: row.subscription.priceMinor,
      currencyCode: row.subscription.currencyCode,
    },
    entitlements: planEntitlements(row.plan),
    limits: (row.plan.limits ?? {}) as PlanLimitSet,
    fromSubscription: true,
  };
}

export function hasEntitlement(effective: EffectiveEntitlements, entitlement: string): boolean {
  return effective.entitlements.includes(entitlement);
}

export type EntitlementDecision =
  | { allowed: true; entitlement: string; planCode: string }
  | {
      allowed: false;
      entitlement: string;
      planCode: string;
      reason: 'not_included';
      /** The cheapest catalogue plan that grants it, for an honest upgrade path. */
      upgradeTo: string | null;
    };

/**
 * A structured yes/no for one capability, with the reason and a route forward.
 * Feature code branches on `allowed`; it never compares plan names itself.
 */
export function decideEntitlement(
  effective: EffectiveEntitlements,
  entitlement: string,
): EntitlementDecision {
  if (hasEntitlement(effective, entitlement)) {
    return { allowed: true, entitlement, planCode: effective.plan.code };
  }
  return {
    allowed: false,
    entitlement,
    planCode: effective.plan.code,
    reason: 'not_included',
    upgradeTo: cheapestPlanGranting(entitlement, effective.plan.code),
  };
}

/**
 * The lowest plan that grants a capability and can actually be bought. A plan
 * priced by staff (Custom) is not offered as a self-serve upgrade path.
 */
export function cheapestPlanGranting(entitlement: string, currentCode: string): string | null {
  const current = PLAN_CATALOGUE.find((plan) => plan.code === currentCode);
  const currentOrder = current?.sortOrder ?? 0;
  const candidate = PLAN_CATALOGUE.filter(
    (plan) =>
      plan.isActive &&
      plan.sortOrder > currentOrder &&
      plan.entitlements.includes(entitlement) &&
      plan.monthlyPriceMinor !== null,
  ).sort((a, b) => a.sortOrder - b.sortOrder)[0];
  return candidate?.code ?? null;
}

/** A usage ceiling; `null` means unlimited and `undefined` means not granted. */
export function limitFor(
  effective: EffectiveEntitlements,
  key: keyof PlanLimitSet,
): number | null | undefined {
  return effective.limits[key];
}

export class EntitlementError extends Error {
  constructor(message = 'This feature is not included in the current plan.') {
    super(message);
    this.name = 'EntitlementError';
  }
}

/**
 * Guard for paid features. Feature code calls this instead of comparing plan
 * names, so one plan rename cannot open or close access by accident.
 */
export async function requireEntitlement(
  db: AppDatabase,
  scope: { userId?: string | null; organisationId?: string | null; now?: Date },
  entitlement: string,
): Promise<EffectiveEntitlements> {
  const effective = await getEffectiveEntitlements(db, scope);
  if (!hasEntitlement(effective, entitlement)) {
    throw new EntitlementError();
  }
  return effective;
}

/** Live subscription for a scope, whatever its status. Used by billing pages. */
export async function getScopedSubscription(
  db: AppDatabase,
  scope: { userId?: string | null; organisationId?: string | null },
) {
  const filter = scope.organisationId
    ? and(
        eq(subscriptions.scope, 'organisation'),
        eq(subscriptions.organisationId, scope.organisationId),
      )
    : scope.userId
      ? and(eq(subscriptions.scope, 'user'), eq(subscriptions.userId, scope.userId))
      : null;
  if (!filter) return null;

  const [row] = await db
    .select({ subscription: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(filter)
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);

  return row ?? null;
}
