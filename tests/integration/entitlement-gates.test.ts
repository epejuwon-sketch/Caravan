import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { EntitlementRequiredError, requireOrganisationEntitlement } from '@/modules/billing/gates';
import {
  organisationMembers,
  organisations,
  subscriptionPlans,
  subscriptions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

/**
 * The organisation entitlement gate, exercised the way the export routes call
 * it: against a real database, with real plan rows.
 */

const NOW = new Date('2026-06-01T00:00:00.000Z');

let client: PGlite;
let db: AppDatabase;
let counter = 0;

function next(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function fixture(planCode: string | null): Promise<{ actor: Actor; organisationId: string }> {
  const [user] = await db
    .insert(users)
    .values({
      email: `${next('gate')}@example.test`,
      displayName: 'Gate Owner',
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!user) throw new Error('fixture user was not created');

  const slug = next('gate-org');
  const [organisation] = await db
    .insert(organisations)
    .values({
      name: `Gate Org ${slug}`,
      slug,
      type: 'ngo',
      countryCode: 'NG',
      createdByUserId: user.id,
    })
    .returning({ id: organisations.id });
  if (!organisation) throw new Error('fixture organisation was not created');

  await db.insert(organisationMembers).values({
    organisationId: organisation.id,
    userId: user.id,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });

  if (planCode) {
    const [plan] = await db
      .select({ id: subscriptionPlans.id })
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, planCode))
      .limit(1);
    if (!plan) throw new Error(`plan ${planCode} is not seeded`);

    await db.insert(subscriptions).values({
      scope: 'organisation',
      organisationId: organisation.id,
      planId: plan.id,
      status: 'active',
      interval: 'month',
      currencyCode: 'NGN',
      priceMinor: 1_000,
      currentPeriodStart: new Date('2026-05-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-12-01T00:00:00.000Z'),
      createdByUserId: user.id,
      createdAt: NOW,
      updatedAt: NOW,
    });
  }

  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, user.id));

  return {
    actor: { userId: user.id, platformRole: 'member', memberships },
    organisationId: organisation.id,
  };
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
});

afterAll(async () => {
  await client.close();
});

describe('requireOrganisationEntitlement', () => {
  it('refuses a paid export on the free plan and names the plan that includes it', async () => {
    const { actor, organisationId } = await fixture(null);

    await expect(
      requireOrganisationEntitlement(db, {
        actor,
        organisationId,
        entitlement: 'audit.export',
        now: NOW,
      }),
    ).rejects.toMatchObject({
      entitlement: 'audit.export',
      planCode: 'free',
      upgradeTo: 'enterprise',
    });
  });

  it('grants organisation reporting on Business but not audit export', async () => {
    const { actor, organisationId } = await fixture('business');

    const effective = await requireOrganisationEntitlement(db, {
      actor,
      organisationId,
      entitlement: 'organisation.reporting',
      now: NOW,
    });
    expect(effective.fromSubscription).toBe(true);

    await expect(
      requireOrganisationEntitlement(db, {
        actor,
        organisationId,
        entitlement: 'audit.export',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(EntitlementRequiredError);
  });

  it('grants both on Enterprise', async () => {
    const { actor, organisationId } = await fixture('enterprise');

    for (const entitlement of ['organisation.reporting', 'audit.export']) {
      const effective = await requireOrganisationEntitlement(db, {
        actor,
        organisationId,
        entitlement,
        now: NOW,
      });
      expect(effective.entitlements).toContain(entitlement);
    }
  });

  it('does not treat an expired subscription as in force', async () => {
    const { actor, organisationId } = await fixture('enterprise');

    await db
      .update(subscriptions)
      .set({
        status: 'expired',
        currentPeriodStart: null,
        currentPeriodEnd: new Date('2026-04-01T00:00:00.000Z'),
        endedAt: new Date('2026-04-01T00:00:00.000Z'),
      })
      .where(eq(subscriptions.organisationId, organisationId));

    await expect(
      requireOrganisationEntitlement(db, {
        actor,
        organisationId,
        entitlement: 'audit.export',
        now: NOW,
      }),
    ).rejects.toMatchObject({ planCode: 'free' });
  });

  it('is scoped: one organisation’s plan does not cover another', async () => {
    const paid = await fixture('enterprise');
    const free = await fixture(null);

    await requireOrganisationEntitlement(db, {
      actor: paid.actor,
      organisationId: paid.organisationId,
      entitlement: 'audit.export',
      now: NOW,
    });

    await expect(
      requireOrganisationEntitlement(db, {
        actor: free.actor,
        organisationId: free.organisationId,
        entitlement: 'audit.export',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(EntitlementRequiredError);
  });
});
