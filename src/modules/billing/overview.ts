import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import {
  canManageScope,
  listScopedInvoices,
  loadScopedSubscription,
  type BillingScopeRef,
  type InvoiceSummary,
} from './access';
import { getEffectiveEntitlements, type EffectiveEntitlements } from './entitlements';
import { getPlanByCode, getPlanById, listPublicPlans } from './plans';
import { describePaymentStatus, type PaymentStatusSummary } from './payments/config';

export type BillingSubscriptionView = {
  id: string;
  status: string;
  planName: string;
  planCode: string;
  interval: 'month' | 'year';
  priceMinor: number;
  currencyCode: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pendingPlanName: string | null;
};

export type BillingOverview = {
  scope: BillingScopeRef;
  effective: EffectiveEntitlements;
  subscription: BillingSubscriptionView | null;
  invoices: InvoiceSummary[];
  canManage: boolean;
  payment: PaymentStatusSummary;
};

/**
 * Everything a billing page renders, assembled in one place so pages do not
 * query billing tables directly and cannot accidentally skip a scope check.
 */
export async function loadBillingOverview(
  db: AppDatabase,
  actor: Actor,
  scope: BillingScopeRef,
  options: { now?: Date; env?: Record<string, string | undefined> } = {},
): Promise<BillingOverview> {
  const now = options.now ?? new Date();
  const [effective, current, invoices] = await Promise.all([
    getEffectiveEntitlements(db, {
      userId: scope.scope === 'user' ? scope.userId : null,
      organisationId: scope.scope === 'organisation' ? scope.organisationId : null,
      now,
    }),
    loadScopedSubscription(db, scope),
    listScopedInvoices(db, scope),
  ]);

  let pendingPlanName: string | null = null;
  if (current?.subscription.pendingPlanId) {
    const pending = await getPlanById(db, current.subscription.pendingPlanId);
    pendingPlanName = pending?.name ?? null;
  }

  return {
    scope,
    effective,
    subscription: current
      ? {
          id: current.subscription.id,
          status: current.subscription.status,
          planName: current.plan.name,
          planCode: current.plan.code,
          interval: current.subscription.interval,
          priceMinor: current.subscription.priceMinor,
          currencyCode: current.subscription.currencyCode,
          currentPeriodStart: current.subscription.currentPeriodStart,
          currentPeriodEnd: current.subscription.currentPeriodEnd,
          cancelAtPeriodEnd: current.subscription.cancelAtPeriodEnd,
          pendingPlanName,
        }
      : null,
    invoices,
    canManage: canManageScope(actor, scope),
    payment: describePaymentStatus(options.env ?? process.env),
  };
}

export type PlanView = {
  code: string;
  name: string;
  description: string | null;
  tier: string;
  monthlyPriceMinor: number | null;
  yearlyPriceMinor: number | null;
  currencyCode: string | null;
  features: string[];
  entitlements: string[];
  limits: Record<string, number | null>;
  requiresOrganisation: boolean;
  sortOrder: number;
};

export async function loadPlanViews(db: AppDatabase): Promise<PlanView[]> {
  const plans = await listPublicPlans(db);
  return plans.map((plan) => ({
    code: plan.code,
    name: plan.name,
    description: plan.description,
    tier: plan.tier,
    monthlyPriceMinor: plan.monthlyPriceMinor,
    yearlyPriceMinor: plan.yearlyPriceMinor,
    currencyCode: plan.currencyCode,
    features: plan.features ?? [],
    entitlements: plan.entitlements ?? [],
    limits: (plan.limits ?? {}) as Record<string, number | null>,
    requiresOrganisation: plan.requiresOrganisation,
    sortOrder: plan.sortOrder,
  }));
}

export async function planByCode(db: AppDatabase, code: string) {
  return getPlanByCode(db, code);
}
