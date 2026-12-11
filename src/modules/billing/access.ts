import { and, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { invoices, subscriptions, subscriptionPlans } from '@/server/db/schema';
import type { BillingScope, SubscriptionStatus } from '@/server/db/schema/enums';
import {
  AuthorisationError,
  authorizeOrganisation,
  canOrganisation,
  getOrganisationRole,
  type Actor,
} from '@/modules/identity/permissions';

/**
 * Billing scope: either the signed-in person's own subscription or one
 * organisation's. Every billing read and write resolves a scope first, so an
 * identifier in a request can never select somebody else's records.
 */
export type BillingScopeRef =
  { scope: 'user'; userId: string } | { scope: 'organisation'; organisationId: string };

export function selfBillingScope(actor: Actor): BillingScopeRef {
  return { scope: 'user', userId: actor.userId };
}

/**
 * Resolves an organisation billing scope. Reading needs `org.billing.read`;
 * changing a plan, cancelling or starting checkout needs `org.billing.manage`,
 * which only an owner holds.
 */
export function organisationBillingScope(
  actor: Actor,
  organisationId: string,
  mode: 'read' | 'manage',
): BillingScopeRef {
  authorizeOrganisation(
    actor,
    organisationId,
    mode === 'read' ? 'org.billing.read' : 'org.billing.manage',
  );
  return { scope: 'organisation', organisationId };
}

/** Role inside an organisation scope, or null for a personal scope. */
export function billingRoleFor(actor: Actor, scope: BillingScopeRef): string | null {
  return scope.scope === 'organisation' ? getOrganisationRole(actor, scope.organisationId) : null;
}

export function canManageScope(actor: Actor, scope: BillingScopeRef): boolean {
  if (scope.scope === 'user') return scope.userId === actor.userId;
  const role = getOrganisationRole(actor, scope.organisationId);
  return role !== null && canOrganisation(role, 'org.billing.manage');
}

export function canReadScope(actor: Actor, scope: BillingScopeRef): boolean {
  if (scope.scope === 'user') return scope.userId === actor.userId;
  const role = getOrganisationRole(actor, scope.organisationId);
  return role !== null && canOrganisation(role, 'org.billing.read');
}

export type ScopedSubscription = {
  subscription: typeof subscriptions.$inferSelect;
  plan: typeof subscriptionPlans.$inferSelect;
};

/** The newest subscription for a scope, whatever its status. */
export async function loadScopedSubscription(
  db: AppDatabase,
  scope: BillingScopeRef,
): Promise<ScopedSubscription | null> {
  const filter =
    scope.scope === 'organisation'
      ? and(
          eq(subscriptions.scope, 'organisation'),
          eq(subscriptions.organisationId, scope.organisationId),
        )
      : and(eq(subscriptions.scope, 'user'), eq(subscriptions.userId, scope.userId));

  const [row] = await db
    .select({ subscription: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(filter)
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);

  return row ?? null;
}

export type InvoiceSummary = {
  id: string;
  number: string;
  status: 'open' | 'paid' | 'void' | 'uncollectible';
  currencyCode: string;
  totalMinor: number;
  issuedAt: Date;
  paidAt: Date | null;
};

export async function listScopedInvoices(
  db: AppDatabase,
  scope: BillingScopeRef,
  limit = 50,
): Promise<InvoiceSummary[]> {
  const filter =
    scope.scope === 'organisation'
      ? eq(invoices.organisationId, scope.organisationId)
      : eq(invoices.userId, scope.userId);

  return db
    .select({
      id: invoices.id,
      number: invoices.number,
      status: invoices.status,
      currencyCode: invoices.currencyCode,
      totalMinor: invoices.totalMinor,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
    })
    .from(invoices)
    .where(filter)
    .orderBy(desc(invoices.issuedAt))
    .limit(limit);
}

/**
 * Loads one invoice inside a scope. A record outside the scope returns null, so
 * a caller cannot tell "missing" from "forbidden" — the same rule the workspace
 * and provider portals use.
 */
export async function loadScopedInvoice(
  db: AppDatabase,
  actor: Actor,
  invoiceId: string,
): Promise<{
  invoice: typeof invoices.$inferSelect;
  scope: BillingScopeRef;
  subscription: typeof subscriptions.$inferSelect | null;
} | null> {
  const [row] = await db.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  if (!row) return null;

  const scope: BillingScopeRef | null = row.userId
    ? { scope: 'user', userId: row.userId }
    : row.organisationId
      ? { scope: 'organisation', organisationId: row.organisationId }
      : null;

  if (!scope || !canReadScope(actor, scope)) return null;

  const [subscription] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.id, row.subscriptionId))
    .limit(1);

  return { invoice: row, scope, subscription: subscription ?? null };
}

export function scopeLabel(scope: BillingScopeRef): string {
  return scope.scope === 'organisation' ? 'Organisation billing' : 'Personal billing';
}

export function assertManageable(actor: Actor, scope: BillingScopeRef): void {
  if (!canManageScope(actor, scope)) throw new AuthorisationError();
}

/** Statuses that still occupy the owner's single live subscription slot. */
export const LIVE_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  'pending',
  'trialing',
  'active',
  'past_due',
  'suspended',
  'cancelled',
];

export type { BillingScope };
