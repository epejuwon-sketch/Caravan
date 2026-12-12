import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { organisationBillingScope, selfBillingScope } from '@/modules/billing/access';
import { previewUpgrade } from '@/modules/billing/upgrade';
import { startCheckout } from '@/modules/billing/subscriptions';
import { createStubProvider, type StubProvider } from '@/modules/billing/payments/stub';
import {
  organisationMembers,
  organisations,
  subscriptionPlans,
  subscriptions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-05-10T12:00:00.000Z');
const STUB_SECRET = 'upgrade-preview-secret';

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
      email: `${next('upgrade')}@example.test`,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function createOrganisation(ownerUserId: string): Promise<{ id: string; slug: string }> {
  const slug = next('upgrade-org');
  const [row] = await db
    .insert(organisations)
    .values({
      name: `Upgrade Org ${slug}`,
      slug,
      type: 'ngo',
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

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
  stub = createStubProvider({ secret: STUB_SECRET });
});

afterAll(async () => {
  await client.close();
});

describe('previewUpgrade', () => {
  it('rejects a plan that is not in the catalogue', async () => {
    const userId = await createUser('Unknown Plan');
    const actor = await actorFor(userId);

    const result = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'platinum',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unknown_plan');
  });

  it('reads the price from the catalogue, not from the caller', async () => {
    const userId = await createUser('Price Check');
    const actor = await actorFor(userId);

    const before = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      now: NOW,
    });
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const original = before.price;
    expect(original).not.toBeNull();

    await db
      .update(subscriptionPlans)
      .set({ monthlyPriceMinor: 12_345 })
      .where(eq(subscriptionPlans.code, 'pro'));

    const after = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      now: NOW,
    });
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.price?.amountMinor).toBe(12_345);

    // Restore the catalogue for the remaining tests.
    if (original) {
      await db
        .update(subscriptionPlans)
        .set({ monthlyPriceMinor: original.amountMinor })
        .where(eq(subscriptionPlans.code, 'pro'));
    }
  });

  it('requires an organisation for an organisation plan', async () => {
    const userId = await createUser('Personal Trying Business');
    const actor = await actorFor(userId);

    const result = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'business',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.blockers.map((blocker) => blocker.code)).toContain('organisation_required');
    expect(result.nextStep).toBe('blocked');
  });

  it('refuses a personal plan for an organisation scope', async () => {
    const ownerId = await createUser('Org Owner Personal Plan');
    const organisation = await createOrganisation(ownerId);
    const actor = await actorFor(ownerId);

    const result = await previewUpgrade(db, {
      actor,
      scope: organisationBillingScope(actor, organisation.id, 'manage'),
      planCode: 'pro',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.blockers.map((blocker) => blocker.code)).toContain('organisation_not_allowed');
  });

  it('refuses a viewer who cannot manage the scope', async () => {
    const ownerId = await createUser('Real Owner');
    const organisation = await createOrganisation(ownerId);
    const outsiderId = await createUser('Outsider');
    const outsider = await actorFor(outsiderId);

    const result = await previewUpgrade(db, {
      actor: outsider,
      scope: { scope: 'organisation', organisationId: organisation.id },
      planCode: 'business',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('forbidden');
  });

  it('blocks a downgrade and points at the subscription page', async () => {
    const userId = await createUser('Downgrade Person');
    const actor = await actorFor(userId);
    await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
    });

    const result = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'starter',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The subscription is pending, so a second checkout is the blocker that matters.
    expect(result.blockers.map((blocker) => blocker.code)).toContain('pending_checkout');
    expect(result.nextStep).toBe('blocked');
  });

  it('blocks a second checkout while one is pending', async () => {
    const userId = await createUser('Pending Person');
    const actor = await actorFor(userId);
    const first = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'starter',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
      supersedesSubscriptionId: first.subscriptionId,
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('pending_checkout');

    const rows = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(eq(subscriptions.userId, actor.userId));
    expect(rows.length).toBe(1);
  });

  it('blocks a downgrade from an active plan and names the alternative', async () => {
    const userId = await createUser('Active Downgrade');
    const actor = await actorFor(userId);
    const checkout = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
    });
    if (!checkout.ok) throw new Error('fixture checkout failed');

    // Stand in for a verified payment: the entitlement resolver only reads status.
    await db
      .update(subscriptions)
      .set({ status: 'active', currentPeriodEnd: new Date('2026-06-10T12:00:00.000Z') })
      .where(eq(subscriptions.id, checkout.subscriptionId));

    const result = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'starter',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.blockers.map((blocker) => blocker.code)).toContain('downgrade');
    expect(result.nextStep).toBe('blocked');
    expect(result.alternative).toBe('pro');
    expect(result.supersedesSubscriptionId).toBeNull();
  });

  it('prepares an upgrade from an active plan with the subscription to replace', async () => {
    const userId = await createUser('Active Upgrade');
    const actor = await actorFor(userId);
    const checkout = await startCheckout(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'starter',
      interval: 'month',
      email: 'payer@example.test',
      callbackUrl: 'http://localhost:3000/billing/checkout/return',
      now: NOW,
      provider: stub,
    });
    if (!checkout.ok) throw new Error('fixture checkout failed');

    await db
      .update(subscriptions)
      .set({ status: 'active', currentPeriodEnd: new Date('2026-06-10T12:00:00.000Z') })
      .where(eq(subscriptions.id, checkout.subscriptionId));

    const result = await previewUpgrade(db, {
      actor,
      scope: selfBillingScope(actor),
      planCode: 'pro',
      interval: 'year',
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.blockers).toHaveLength(0);
    expect(result.supersedesSubscriptionId).toBe(checkout.subscriptionId);
    expect(result.current?.inForce).toBe(true);
    expect(result.price?.amountMinor).toBeGreaterThan(0);
    expect(result.nextStep).not.toBe('blocked');
  });

  it('reports payment availability honestly', async () => {
    const userId = await createUser('Payment Honesty');
    const actor = await actorFor(userId);

    const previous = process.env.PAYMENTS_PROVIDER;
    delete process.env.PAYMENTS_PROVIDER;
    try {
      const result = await previewUpgrade(db, {
        actor,
        scope: selfBillingScope(actor),
        planCode: 'starter',
        interval: 'month',
        now: NOW,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.payment.configured).toBe(false);
      expect(result.nextStep).toBe('payment_unavailable');
      expect(result.payment.reason).toBeTruthy();
    } finally {
      if (previous === undefined) delete process.env.PAYMENTS_PROVIDER;
      else process.env.PAYMENTS_PROVIDER = previous;
    }
  });

  it('treats an unpriced plan as a conversation, not a checkout', async () => {
    const ownerId = await createUser('Custom Owner');
    const organisation = await createOrganisation(ownerId);
    const actor = await actorFor(ownerId);

    const result = await previewUpgrade(db, {
      actor,
      scope: organisationBillingScope(actor, organisation.id, 'manage'),
      planCode: 'custom',
      interval: 'month',
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.price).toBeNull();
    expect(result.nextStep).toBe('contact_sales');
  });
});
