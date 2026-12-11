import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import {
  canManageScope,
  listScopedInvoices,
  loadScopedInvoice,
  loadScopedSubscription,
  organisationBillingScope,
  selfBillingScope,
} from '@/modules/billing/access';
import { getEffectiveEntitlements, hasEntitlement } from '@/modules/billing/entitlements';
import {
  cancelSubscription,
  requestPlanChange,
  resumeSubscription,
  startCheckout,
} from '@/modules/billing/subscriptions';
import { loadInvoiceDetail } from '@/modules/billing/invoices';
import { resolvePaymentProvider, describePaymentStatus } from '@/modules/billing/payments/config';
import { createStubProvider, type StubProvider } from '@/modules/billing/payments/stub';
import {
  processPaymentWebhook,
  reconcilePaymentAttempt,
} from '@/modules/billing/payments/webhooks';
import {
  auditEvents,
  invoices,
  organisationMembers,
  organisations,
  paymentAttempts,
  paymentTransactions,
  paymentWebhookEvents,
  subscriptionEvents,
  subscriptionPlans,
  subscriptions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-03-15T10:00:00.000Z');
const STUB_SECRET = 'integration-stub-secret';

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let stub: StubProvider;

function next(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(displayName: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      email: `${next('billing')}@example.test`,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function createOrganisation(
  ownerUserId: string,
  type: 'sme' | 'ngo' | 'university' = 'ngo',
): Promise<{ id: string; slug: string }> {
  const slug = next('billing-org');
  const [row] = await db
    .insert(organisations)
    .values({
      name: `Billing Org ${slug}`,
      slug,
      type,
      countryCode: 'NG',
      createdByUserId: ownerUserId,
    })
    .returning({ id: organisations.id, slug: organisations.slug });
  if (!row) throw new Error('fixture organisation was not created');

  await db.insert(organisationMembers).values({
    organisationId: row.id,
    userId: ownerUserId,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });
  return row;
}

async function addMember(
  organisationId: string,
  userId: string,
  role: 'admin' | 'reviewer' | 'member',
): Promise<void> {
  await db.insert(organisationMembers).values({
    organisationId,
    userId,
    role,
    status: 'active',
    joinedAt: NOW,
  });
}

async function actorFor(
  userId: string,
  platformRole: Actor['platformRole'] = 'member',
): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));
  return { userId, platformRole, memberships };
}

async function personalActor(): Promise<{ actor: Actor; email: string }> {
  const userId = await createUser('Billing Person');
  const [row] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return { actor: await actorFor(userId), email: row?.email ?? 'person@example.test' };
}

type Checkout = Extract<Awaited<ReturnType<typeof startCheckout>>, { ok: true }>;

async function startPersonalCheckout(
  actor: Actor,
  planCode: string,
  options: { interval?: 'month' | 'year'; supersedes?: string } = {},
): Promise<Checkout> {
  const result = await startCheckout(db, {
    actor,
    scope: selfBillingScope(actor),
    planCode,
    interval: options.interval ?? 'month',
    email: 'payer@example.test',
    callbackUrl: 'http://localhost:3000/billing/checkout/return',
    now: NOW,
    provider: stub,
    supersedesSubscriptionId: options.supersedes ?? null,
  });
  if (!result.ok) throw new Error(`checkout failed: ${result.code} ${result.message}`);
  return result;
}

function webhookBody(
  reference: string,
  overrides: Partial<{
    id: string;
    type: string;
    transactionId: string;
    status: string;
    timestamp: number;
  }> = {},
): string {
  return JSON.stringify({
    id: overrides.id ?? next('evt'),
    type: overrides.type ?? 'charge.success',
    reference,
    transactionId: overrides.transactionId ?? next('tx'),
    status: overrides.status ?? 'success',
    timestamp: overrides.timestamp ?? Math.floor(NOW.getTime() / 1000),
  });
}

function deliver(body: string, signature?: string) {
  return processPaymentWebhook(db, {
    provider: stub,
    headers: { 'x-stub-signature': signature ?? stub.sign(body) },
    rawBody: body,
    now: NOW,
  });
}

/** Settles the stub at the attempt's own amount and delivers a valid webhook. */
async function payAttempt(checkout: Checkout, amountOverride?: number) {
  const [attempt] = await db
    .select()
    .from(paymentAttempts)
    .where(eq(paymentAttempts.id, checkout.attemptId))
    .limit(1);
  if (!attempt) throw new Error('attempt missing');

  stub.settle(attempt.providerReference, {
    amountMinor: amountOverride ?? attempt.amountMinor,
    currencyCode: attempt.currencyCode,
    providerTransactionId: next('stubtx'),
  });

  const body = webhookBody(attempt.providerReference);
  return { attempt, body, outcome: await deliver(body) };
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
  stub = createStubProvider({ secret: STUB_SECRET });
});

afterAll(async () => {
  await client.close();
});

describe('plan catalogue and entitlements', () => {
  it('seeds seven public plans with prices in minor units', async () => {
    const rows = await db.select().from(subscriptionPlans);
    expect(rows.length).toBe(7);
    const business = rows.find((row) => row.code === 'business');
    expect(business?.monthlyPriceMinor).toBe(2_500_000);
    expect(business?.currencyCode).toBe('NGN');
    expect(business?.entitlements).toContain('organisation.seats');
    expect(business?.isPublic).toBe(true);
  });

  it('gives a user with no subscription the free entitlements only', async () => {
    const { actor } = await personalActor();
    const effective = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(effective.plan.code).toBe('free');
    expect(effective.fromSubscription).toBe(false);
    // Every plan includes AURIELA; the free allowance is the smallest, not zero.
    expect(hasEntitlement(effective, 'auriela.assistant')).toBe(true);
    expect(effective.limits.savedOpportunities).toBe(10);
    expect(effective.limits.activeApplications).toBe(3);
    expect(effective.limits.aurielaTurnsPerMonth).toBe(20);
    expect(hasEntitlement(effective, 'matching.advanced')).toBe(false);
  });

  it('does not grant a plan because a checkout exists', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'pro');

    const effective = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(effective.plan.code).toBe('free');
    expect(effective.fromSubscription).toBe(false);
    expect(checkout.authorizationUrl).toBeNull();
    expect(checkout.sandbox).toBe(true);
  });
});

describe('checkout', () => {
  it('creates a pending subscription, an open invoice and one attempt', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');

    const [subscription] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(subscription?.status).toBe('pending');
    expect(subscription?.priceMinor).toBe(350_000);
    expect(subscription?.currentPeriodEnd).toBeNull();

    const detail = await loadInvoiceDetail(db, checkout.invoiceId);
    expect(detail?.invoice.status).toBe('open');
    expect(detail?.invoice.totalMinor).toBe(350_000);
    expect(detail?.invoice.subtotalMinor).toBe(350_000);
    expect(detail?.items).toHaveLength(1);
    expect(detail?.items[0]?.amountMinor).toBe(350_000);
    expect(detail?.attempts).toHaveLength(1);
    expect(detail?.attempts[0]?.status).toBe('pending');
    expect(detail?.transactions).toHaveLength(0);

    const [event] = await db
      .select()
      .from(subscriptionEvents)
      .where(eq(subscriptionEvents.subscriptionId, checkout.subscriptionId));
    expect(event?.reason).toBe('checkout_started');
  });

  it('refuses checkout when no payment provider is configured and writes nothing', async () => {
    const { actor } = await personalActor();
    const before = await db.select({ id: subscriptions.id }).from(subscriptions);

    const result = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      env: {},
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('payments_unavailable');

    const after = await db.select({ id: subscriptions.id }).from(subscriptions);
    expect(after.length).toBe(before.length);
  });

  it('refuses a second live subscription for the same owner', async () => {
    const { actor } = await personalActor();
    await startPersonalCheckout(actor, 'starter');

    const result = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('already_subscribed');
  });

  it('refuses an organisation-only plan for a personal scope', async () => {
    const { actor } = await personalActor();
    const result = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'business',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('plan_not_available');
  });

  it('refuses an unpriced plan', async () => {
    const ownerId = await createUser('Org Owner');
    const organisation = await createOrganisation(ownerId);
    const owner = await actorFor(ownerId);

    const result = await startCheckout(db, {
      actor: owner,
      scope: organisationBillingScope(owner, organisation.id, 'manage'),
      planCode: 'custom',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/organisations/x/billing',
      now: NOW,
      provider: stub,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('price_not_published');
  });
});

describe('webhook verification', () => {
  it('activates the subscription only after a verified transaction', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'pro');

    const { outcome } = await payAttempt(checkout);
    expect(outcome.status).toBe('processed');

    const [subscription] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(subscription?.status).toBe('active');
    expect(subscription?.currentPeriodStart?.toISOString()).toBe(NOW.toISOString());
    expect(subscription?.currentPeriodEnd?.toISOString()).toBe('2026-04-15T10:00:00.000Z');

    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, checkout.invoiceId));
    expect(invoice?.status).toBe('paid');
    expect(invoice?.paidAt?.toISOString()).toBe(NOW.toISOString());

    const transactions = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.attemptId, checkout.attemptId));
    expect(transactions).toHaveLength(1);
    expect(transactions[0]?.status).toBe('succeeded');

    const effective = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(effective.plan.code).toBe('pro');
    expect(hasEntitlement(effective, 'auriela.assistant')).toBe(true);

    const audits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'billing.payment.verified'));
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits[0]?.metadata)).not.toMatch(/secret|card|cvv/i);
  });

  it('rejects a forged signature and touches nothing', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');
    const [attempt] = await db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, checkout.attemptId));

    stub.settle(attempt!.providerReference, {
      amountMinor: attempt!.amountMinor,
      currencyCode: attempt!.currencyCode,
    });

    const body = webhookBody(attempt!.providerReference);
    const outcome = await deliver(body, 'deadbeef'.repeat(8));
    expect(outcome.status).toBe('rejected');
    if (outcome.status !== 'rejected') return;
    expect(outcome.reason).toBe('signature_mismatch');

    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(row?.status).toBe('pending');

    const [event] = await db
      .select()
      .from(paymentWebhookEvents)
      .where(eq(paymentWebhookEvents.signatureValid, false));
    expect(event?.status).toBe('rejected');
  });

  it('ignores a duplicate delivery without extending the period twice', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');
    const { body, outcome } = await payAttempt(checkout);
    expect(outcome.status).toBe('processed');

    const [first] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));

    const second = await deliver(body);
    expect(second.status).toBe('duplicate');

    const [after] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(after?.currentPeriodEnd?.toISOString()).toBe(first?.currentPeriodEnd?.toISOString());

    const transactions = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.attemptId, checkout.attemptId));
    expect(transactions).toHaveLength(1);
  });

  it('processes only one of two concurrent deliveries', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');

    const [attempt] = await db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, checkout.attemptId));
    stub.settle(attempt!.providerReference, {
      amountMinor: attempt!.amountMinor,
      currencyCode: attempt!.currencyCode,
      providerTransactionId: next('concurrent'),
    });

    const body = webhookBody(attempt!.providerReference, { id: next('evt') });
    const [a, b] = await Promise.all([deliver(body), deliver(body)]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual(['duplicate', 'processed']);

    const transactions = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.attemptId, checkout.attemptId));
    expect(transactions).toHaveLength(1);
  });

  it('rejects an amount mismatch even with a valid signature', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');
    const { outcome } = await payAttempt(checkout, 100);
    expect(outcome.status).toBe('rejected');
    if (outcome.status !== 'rejected') return;
    expect(outcome.reason).toBe('amount_mismatch');

    const [subscription] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(subscription?.status).toBe('pending');

    const effective = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(effective.plan.code).toBe('free');
  });

  it('rejects a stale signed event outside the replay window', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');
    const [attempt] = await db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, checkout.attemptId));

    stub.settle(attempt!.providerReference, {
      amountMinor: attempt!.amountMinor,
      currencyCode: attempt!.currencyCode,
    });

    const body = webhookBody(attempt!.providerReference, {
      timestamp: Math.floor(NOW.getTime() / 1000) - 3_600,
    });
    const outcome = await deliver(body);
    expect(outcome.status).toBe('rejected');
    if (outcome.status !== 'rejected') return;
    expect(outcome.reason).toBe('stale_signature');
  });

  it('ignores an event for an unknown reference', async () => {
    const body = webhookBody('CRV-UNKNOWN-00000000');
    const outcome = await deliver(body);
    expect(outcome.status).toBe('ignored');
    if (outcome.status !== 'ignored') return;
    expect(outcome.reason).toBe('unknown_reference');
  });

  it('does not grant access when the provider cannot verify', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');
    // Never settled: the stub reports `pending`, so the event is ignored.
    const [attempt] = await db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, checkout.attemptId));

    const outcome = await deliver(webhookBody(attempt!.providerReference));
    expect(outcome.status).toBe('ignored');

    const effective = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(effective.plan.code).toBe('free');
  });
});

describe('reconciliation', () => {
  it('verifies server-side and applies the payment once', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');

    const pending = await reconcilePaymentAttempt(db, {
      provider: stub,
      reference: checkout.reference,
      now: NOW,
    });
    expect(pending.status).toBe('pending');

    const [attempt] = await db
      .select()
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, checkout.attemptId));
    stub.settle(attempt!.providerReference, {
      amountMinor: attempt!.amountMinor,
      currencyCode: attempt!.currencyCode,
    });

    const paid = await reconcilePaymentAttempt(db, {
      provider: stub,
      reference: checkout.reference,
      now: NOW,
      actorUserId: actor.userId,
    });
    expect(paid.status).toBe('paid');

    const again = await reconcilePaymentAttempt(db, {
      provider: stub,
      reference: checkout.reference,
      now: NOW,
    });
    expect(again.status).toBe('paid');

    const transactions = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.attemptId, checkout.attemptId));
    expect(transactions).toHaveLength(1);
  });
});

describe('cancellation and plan changes', () => {
  async function activeSubscription(planCode = 'pro') {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, planCode);
    await payAttempt(checkout);
    return { actor, checkout };
  }

  it('keeps access until the period end when cancelled', async () => {
    const { actor, checkout } = await activeSubscription();

    const result = await cancelSubscription(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      now: NOW,
    });
    expect(result.ok).toBe(true);

    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(row?.status).toBe('active');
    expect(row?.cancelAtPeriodEnd).toBe(true);

    // Still entitling today, not entitling after the paid-through date.
    const today = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(today.plan.code).toBe('pro');
    const later = await getEffectiveEntitlements(db, {
      userId: actor.userId,
      now: new Date('2026-04-16T10:00:00.000Z'),
    });
    expect(later.plan.code).toBe('free');
  });

  it('reverts a scheduled cancellation', async () => {
    const { actor, checkout } = await activeSubscription();
    await cancelSubscription(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      now: NOW,
    });
    const resumed = await resumeSubscription(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      now: NOW,
    });
    expect(resumed.ok).toBe(true);

    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(row?.cancelAtPeriodEnd).toBe(false);
    expect(row?.status).toBe('active');
  });

  it('cancels a pending subscription immediately, since nothing was paid', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');

    const result = await cancelSubscription(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      immediately: true,
      now: NOW,
    });
    expect(result.ok).toBe(true);

    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(row?.status).toBe('expired');
  });

  it('refuses immediate cancellation of a paid subscription', async () => {
    const { actor, checkout } = await activeSubscription();
    const result = await cancelSubscription(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      immediately: true,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('invalid_state');
  });

  it('schedules a downgrade and sends an upgrade to checkout', async () => {
    const { actor, checkout } = await activeSubscription('pro');

    const downgrade = await requestPlanChange(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      planCode: 'starter',
      interval: 'month',
      now: NOW,
    });
    expect(downgrade.ok).toBe(true);

    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, checkout.subscriptionId));
    expect(row?.pendingPlanId).not.toBeNull();

    const upgrade = await requestPlanChange(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      planCode: 'enterprise',
      interval: 'month',
      now: NOW,
    });
    // Enterprise is organisation-only, so it is refused before the price check.
    expect(upgrade.ok).toBe(false);

    const toStarterThenPro = await requestPlanChange(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      planCode: 'pro',
      interval: 'year',
      now: NOW,
    });
    expect(toStarterThenPro.ok).toBe(true);
  });

  it('applies a scheduled downgrade when the next renewal is paid', async () => {
    const { actor, checkout } = await activeSubscription('pro');

    await requestPlanChange(db, {
      actor,
      scope: selfBillingScope(actor),
      subscriptionId: checkout.subscriptionId,
      planCode: 'starter',
      interval: 'month',
      now: NOW,
    });

    const renewal = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
      supersedesSubscriptionId: checkout.subscriptionId,
    });
    expect(renewal.ok).toBe(true);
    if (!renewal.ok) return;
    await payAttempt(renewal);

    const current = await loadScopedSubscription(db, selfBillingScope(actor));
    expect(current?.plan.code).toBe('starter');
    expect(current?.subscription.status).toBe('active');
    expect(current?.subscription.pendingPlanId).toBeNull();
  });
});

describe('upgrade', () => {
  it('switches the plan only after the upgrade is paid', async () => {
    const { actor } = await personalActor();
    const first = await startPersonalCheckout(actor, 'starter');
    await payAttempt(first);

    const upgrade = await startPersonalCheckout(actor, 'pro', {
      supersedes: first.subscriptionId,
    });
    expect(upgrade.subscriptionId).toBe(first.subscriptionId);

    // Still on Starter until the upgrade payment is verified.
    const before = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(before.plan.code).toBe('starter');

    await payAttempt(upgrade);

    const after = await getEffectiveEntitlements(db, { userId: actor.userId, now: NOW });
    expect(after.plan.code).toBe('pro');
    expect(after.plan.subscriptionId).toBe(first.subscriptionId);

    const rows = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, actor.userId));
    expect(rows).toHaveLength(1);
  });
});

describe('billing access control', () => {
  it('does not expose another person’s invoice', async () => {
    const { actor } = await personalActor();
    const checkout = await startPersonalCheckout(actor, 'starter');

    const other = await personalActor();
    expect(await loadScopedInvoice(db, other.actor, checkout.invoiceId)).toBeNull();
    expect(await loadScopedInvoice(db, actor, checkout.invoiceId)).not.toBeNull();
    expect(
      await listScopedInvoices(
        db,
        other.actor ? selfBillingScope(other.actor) : selfBillingScope(other.actor),
      ),
    ).toEqual([]);
  });

  it('limits organisation billing to owners and admins, and management to owners', async () => {
    const ownerId = await createUser('Billing Owner');
    const organisation = await createOrganisation(ownerId);
    const owner = await actorFor(ownerId);

    const adminId = await createUser('Billing Admin');
    await addMember(organisation.id, adminId, 'admin');
    const admin = await actorFor(adminId);

    const memberId = await createUser('Billing Member');
    await addMember(organisation.id, memberId, 'member');
    const member = await actorFor(memberId);

    expect(canManageScope(owner, { scope: 'organisation', organisationId: organisation.id })).toBe(
      true,
    );
    expect(canManageScope(admin, { scope: 'organisation', organisationId: organisation.id })).toBe(
      false,
    );

    // A member cannot even read organisation billing.
    expect(() => organisationBillingScope(member, organisation.id, 'read')).toThrow();

    // An admin can read but not manage.
    expect(organisationBillingScope(admin, organisation.id, 'read').scope).toBe('organisation');
    expect(() => organisationBillingScope(admin, organisation.id, 'manage')).toThrow();

    const result = await startCheckout(db, {
      actor: member,
      scope: { scope: 'organisation', organisationId: organisation.id },
      planCode: 'business',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/organisations/x/billing',
      now: NOW,
      provider: stub,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('forbidden');
  });

  it('keeps organisation invoices inside the organisation', async () => {
    const ownerId = await createUser('Org Payer');
    const organisation = await createOrganisation(ownerId);
    const owner = await actorFor(ownerId);

    const checkout = await startCheckout(db, {
      actor: owner,
      scope: organisationBillingScope(owner, organisation.id, 'manage'),
      planCode: 'business',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/organisations/x/billing',
      now: NOW,
      provider: stub,
    });
    expect(checkout.ok).toBe(true);
    if (!checkout.ok) return;

    const outsider = await personalActor();
    expect(await loadScopedInvoice(db, outsider.actor, checkout.invoiceId)).toBeNull();

    const organisationInvoices = await listScopedInvoices(db, {
      scope: 'organisation',
      organisationId: organisation.id,
    });
    expect(organisationInvoices.map((invoice) => invoice.id)).toContain(checkout.invoiceId);

    const personalInvoices = await listScopedInvoices(db, selfBillingScope(outsider.actor));
    expect(personalInvoices.map((invoice) => invoice.id)).not.toContain(checkout.invoiceId);
  });
});

describe('payment configuration', () => {
  it('reports no provider honestly when nothing is configured', () => {
    const status = describePaymentStatus({});
    expect(status.configured).toBe(false);
    expect(status.reason).toBe('not_configured');
    expect(status.liveBlocked).toBe(true);
  });

  it('refuses live mode in this build', () => {
    const resolved = resolvePaymentProvider({
      PAYMENTS_PROVIDER: 'paystack',
      PAYMENTS_MODE: 'live',
      PAYSTACK_SECRET_KEY: 'sk_test_example',
    });
    expect(resolved.ok).toBe(false);
    if (resolved.ok) return;
    expect(resolved.reason).toBe('live_disabled');
  });

  it('requires a Paystack secret key for sandbox mode', () => {
    const resolved = resolvePaymentProvider({ PAYMENTS_PROVIDER: 'paystack' });
    expect(resolved.ok).toBe(false);
    if (resolved.ok) return;
    expect(resolved.reason).toBe('credential_missing');
  });

  it('refuses the stub in production', () => {
    const resolved = resolvePaymentProvider({ PAYMENTS_PROVIDER: 'stub', NODE_ENV: 'production' });
    expect(resolved.ok).toBe(false);
    if (resolved.ok) return;
    expect(resolved.reason).toBe('stub_disabled');
  });

  it('never includes a credential in the status summary', () => {
    const status = describePaymentStatus({
      PAYMENTS_PROVIDER: 'paystack',
      PAYSTACK_SECRET_KEY: 'sk_test_supersecret',
    });
    expect(JSON.stringify(status)).not.toContain('sk_test_supersecret');
  });
});

describe('financial invariants', () => {
  it('stores totals that equal the sum of their lines', async () => {
    const rows = await db
      .select({
        invoiceId: invoices.id,
        total: invoices.totalMinor,
        subtotal: invoices.subtotalMinor,
      })
      .from(invoices);
    for (const row of rows) {
      const [sum] = await db
        .select({ value: sql<number>`coalesce(sum(amount_minor), 0)::int` })
        .from(sql`invoice_line_items`)
        .where(sql`invoice_id = ${row.invoiceId}`);
      expect(Number(sum?.value ?? 0)).toBe(row.subtotal);
      expect(row.total).toBe(row.subtotal);
    }
  });

  it('never records a transaction without a succeeded attempt', async () => {
    const rows = await db
      .select({ attemptStatus: paymentAttempts.status })
      .from(paymentTransactions)
      .innerJoin(paymentAttempts, eq(paymentAttempts.id, paymentTransactions.attemptId));
    for (const row of rows) {
      expect(row.attemptStatus).toBe('succeeded');
    }
  });

  it('keeps one webhook row per provider event id', async () => {
    const rows = await db
      .select({
        provider: paymentWebhookEvents.provider,
        eventId: paymentWebhookEvents.providerEventId,
      })
      .from(paymentWebhookEvents);
    const keys = new Set(rows.map((row) => `${row.provider}:${row.eventId}`));
    expect(keys.size).toBe(rows.length);
  });
});
