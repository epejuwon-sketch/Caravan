import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { loadUsageSummary, resolvePlanContexts } from '@/modules/billing/allowances';
import { submitSalesEnquiry } from '@/modules/billing/enquiries';
import {
  consumeUsage,
  countLiveUsage,
  calendarMonthPeriod,
  releaseUsage,
} from '@/modules/billing/usage';
import { createApplication } from '@/modules/workspace/applications';
import { listSavedOpportunities, toggleSavedOpportunity } from '@/modules/workspace/saved';
import { inviteMember } from '@/modules/organisations/service';
import {
  applicantProfiles,
  applications,
  opportunities,
  organisationInvitations,
  organisationMembers,
  organisations,
  salesEnquiries,
  subscriptionPlans,
  subscriptions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-03-15T10:00:00.000Z');
const PERIOD = calendarMonthPeriod(NOW);
// Invitations must expire after their real creation timestamp, so the seat
// tests work from the wall clock rather than the fixed fixture date.
const LIVE = new Date();

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let reviewerId = '';

function next(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(label = 'Person'): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      email: `${next('ent')}@example.test`,
      displayName: label,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function actorFor(userId: string): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));
  return { userId, platformRole: 'member', memberships };
}

async function createOrganisation(ownerUserId: string): Promise<string> {
  const slug = next('ent-org');
  const [row] = await db
    .insert(organisations)
    .values({
      name: `Entitlement Org ${slug}`,
      slug,
      type: 'ngo',
      countryCode: 'NG',
      createdByUserId: ownerUserId,
    })
    .returning({ id: organisations.id });
  if (!row) throw new Error('fixture organisation was not created');
  await db.insert(organisationMembers).values({
    organisationId: row.id,
    userId: ownerUserId,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });
  return row.id;
}

async function addMember(
  organisationId: string,
  userId: string,
  role: 'admin' | 'member' = 'member',
): Promise<void> {
  await db.insert(organisationMembers).values({
    organisationId,
    userId,
    role,
    status: 'active',
    joinedAt: NOW,
  });
}

/** A live, paid subscription inserted directly: checkout is covered elsewhere. */
async function subscribe(
  code: string,
  owner: { userId: string } | { organisationId: string },
  now: Date = NOW,
): Promise<void> {
  const [plan] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, code))
    .limit(1);
  if (!plan) throw new Error(`missing plan ${code}`);

  await db.insert(subscriptions).values({
    scope: 'userId' in owner ? 'user' : 'organisation',
    userId: 'userId' in owner ? owner.userId : null,
    organisationId: 'organisationId' in owner ? owner.organisationId : null,
    planId: plan.id,
    status: 'active',
    interval: 'month',
    currencyCode: 'NGN',
    priceMinor: plan.monthlyPriceMinor ?? 0,
    currentPeriodStart: calendarMonthPeriod(now).start,
    currentPeriodEnd: calendarMonthPeriod(now).end,
    createdByUserId: 'userId' in owner ? owner.userId : null,
    createdAt: now,
    updatedAt: now,
  });
}

async function publishedOpportunity(): Promise<{ id: string; slug: string }> {
  const [row] = await db
    .insert(opportunities)
    .values({
      slug: next('ent-grant'),
      title: 'Entitlement Test Grant',
      summary: 'A grant used by the allowance tests.',
      fundingType: 'grant',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['sme'],
      officialUrl: 'https://example.org/entitlement-grant',
      verificationStatus: 'verified',
      publicationStatus: 'published',
      lastVerifiedAt: NOW,
      verifiedByUserId: reviewerId,
      reviewedAt: NOW,
      reviewedByUserId: reviewerId,
      publishedAt: NOW,
      closesAt: new Date('2026-09-30T22:59:00.000Z'),
      deadlineTimezone: 'Africa/Lagos',
    })
    .returning({ id: opportunities.id, slug: opportunities.slug });
  if (!row) throw new Error('fixture opportunity was not created');
  return row;
}

async function giveProfile(userId: string): Promise<void> {
  await db.insert(applicantProfiles).values({
    userId,
    applicantType: 'sme',
    countryCode: 'NG',
    registrationStatus: 'registered',
    registrationTypes: ['CAC'],
    sectors: ['Agriculture'],
  });
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
  reviewerId = await createUser('Fixture reviewer');
});

afterAll(async () => {
  await client.close();
});

describe('saved opportunity allowance', () => {
  it('refuses the eleventh save on the free plan and keeps the first ten', async () => {
    const userId = await createUser('Free saver');
    const actor = await actorFor(userId);
    const created: Array<{ id: string; slug: string }> = [];
    for (let index = 0; index < 10; index += 1) created.push(await publishedOpportunity());

    for (const opportunity of created) {
      const outcome = await toggleSavedOpportunity(db, {
        actor,
        opportunityId: opportunity.id,
        save: true,
        now: NOW,
      });
      expect(outcome.ok, opportunity.slug).toBe(true);
    }

    const extra = await publishedOpportunity();
    const refusal = await toggleSavedOpportunity(db, {
      actor,
      opportunityId: extra.id,
      save: true,
      now: NOW,
    });

    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.code).toBe('limit_reached');
    if (refusal.code !== 'limit_reached') return;
    expect(refusal.used).toBe(10);
    expect(refusal.limit).toBe(10);
    expect(refusal.message).toContain('10');

    expect(await listSavedOpportunities(db, userId)).toHaveLength(10);
    expect(
      await countLiveUsage(db, {
        subject: { type: 'user', id: userId },
        metric: 'saved_opportunities',
      }),
    ).toBe(10);
  });

  it('frees a slot when an opportunity is unsaved', async () => {
    const userId = await createUser('Slot trader');
    const actor = await actorFor(userId);
    const created: Array<{ id: string; slug: string }> = [];
    for (let index = 0; index < 11; index += 1) created.push(await publishedOpportunity());

    for (const opportunity of created.slice(0, 10)) {
      await toggleSavedOpportunity(db, {
        actor,
        opportunityId: opportunity.id,
        save: true,
        now: NOW,
      });
    }
    expect(
      (
        await toggleSavedOpportunity(db, {
          actor,
          opportunityId: created[10]!.id,
          save: true,
          now: NOW,
        })
      ).ok,
    ).toBe(false);

    await toggleSavedOpportunity(db, {
      actor,
      opportunityId: created[0]!.id,
      save: false,
      now: NOW,
    });
    const second = await toggleSavedOpportunity(db, {
      actor,
      opportunityId: created[10]!.id,
      save: true,
      now: NOW,
    });
    expect(second.ok).toBe(true);
  });

  it('does not charge for saving something already saved', async () => {
    const userId = await createUser('Repeat saver');
    const actor = await actorFor(userId);
    const opportunity = await publishedOpportunity();

    for (let index = 0; index < 12; index += 1) {
      const outcome = await toggleSavedOpportunity(db, {
        actor,
        opportunityId: opportunity.id,
        save: true,
        now: NOW,
      });
      expect(outcome.ok).toBe(true);
    }
    expect(
      await countLiveUsage(db, {
        subject: { type: 'user', id: userId },
        metric: 'saved_opportunities',
      }),
    ).toBe(1);
  });

  it('raises a member ceiling to the organisation plan', async () => {
    const ownerId = await createUser('Owner');
    const memberId = await createUser('Member');
    const organisationId = await createOrganisation(ownerId);
    await addMember(organisationId, memberId);
    await subscribe('business', { organisationId });

    const contexts = await resolvePlanContexts(db, { userId: memberId, now: NOW });
    expect(contexts.organisation?.plan.code).toBe('business');

    const actor = await actorFor(memberId);
    const created: Array<{ id: string; slug: string }> = [];
    for (let index = 0; index < 11; index += 1) created.push(await publishedOpportunity());

    for (const opportunity of created) {
      const outcome = await toggleSavedOpportunity(db, {
        actor,
        opportunityId: opportunity.id,
        save: true,
        now: NOW,
      });
      expect(outcome.ok, opportunity.slug).toBe(true);
    }
  });
});

describe('active application allowance', () => {
  it('refuses a fourth active application on the free plan', async () => {
    const userId = await createUser('Applicant');
    await giveProfile(userId);
    const actor = await actorFor(userId);

    for (let index = 0; index < 3; index += 1) {
      const outcome = await createApplication(db, {
        actor,
        opportunitySlug: (await publishedOpportunity()).slug,
        now: NOW,
      });
      expect(outcome.ok, `application ${index + 1}`).toBe(true);
    }

    const refusal = await createApplication(db, {
      actor,
      opportunitySlug: (await publishedOpportunity()).slug,
      now: NOW,
    });

    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.code).toBe('limit_reached');
    if (refusal.code !== 'limit_reached') return;
    expect(refusal.limit).toBe(3);
    expect(refusal.used).toBe(3);

    const stored = await db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.applicantUserId, userId));
    expect(stored).toHaveLength(3);
  });

  it('frees a slot when an application is withdrawn', async () => {
    const userId = await createUser('Withdrawer');
    await giveProfile(userId);
    const actor = await actorFor(userId);

    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const outcome = await createApplication(db, {
        actor,
        opportunitySlug: (await publishedOpportunity()).slug,
        now: NOW,
      });
      if (outcome.ok) created.push(outcome.applicationId);
    }
    expect(created).toHaveLength(3);

    await db
      .update(applications)
      .set({ status: 'withdrawn', statusChangedAt: NOW, updatedAt: NOW })
      .where(eq(applications.id, created[0]!));

    const fourth = await createApplication(db, {
      actor,
      opportunitySlug: (await publishedOpportunity()).slug,
      now: NOW,
    });
    expect(fourth.ok).toBe(true);
  });
});

describe('AURIELA turn metering', () => {
  const subject = (id: string) => ({ type: 'user' as const, id });

  it('counts each turn once, even when a request is retried', async () => {
    const userId = await createUser('Asker');
    const key = `auriela:${next('msg')}`;

    const first = await consumeUsage(db, {
      subject: subject(userId),
      metric: 'auriela_turns',
      limit: 20,
      period: PERIOD,
      idempotencyKey: key,
      now: NOW,
    });
    const retry = await consumeUsage(db, {
      subject: subject(userId),
      metric: 'auriela_turns',
      limit: 20,
      period: PERIOD,
      idempotencyKey: key,
      now: NOW,
    });

    expect(first.ok).toBe(true);
    expect(retry.ok).toBe(true);
    if (!first.ok || !retry.ok) return;
    expect(retry.duplicate).toBe(true);
    expect(retry.used).toBe(first.used);
  });

  it('refuses the twenty-first turn and reports the figure', async () => {
    const userId = await createUser('Chatter');
    for (let index = 0; index < 20; index += 1) {
      const outcome = await consumeUsage(db, {
        subject: subject(userId),
        metric: 'auriela_turns',
        limit: 20,
        period: PERIOD,
        idempotencyKey: `auriela:${userId}:${index}`,
        now: NOW,
      });
      expect(outcome.ok).toBe(true);
    }

    const refusal = await consumeUsage(db, {
      subject: subject(userId),
      metric: 'auriela_turns',
      limit: 20,
      period: PERIOD,
      idempotencyKey: `auriela:${userId}:21`,
      now: NOW,
    });

    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.code).toBe('limit_reached');
    if (refusal.code !== 'limit_reached') return;
    expect(refusal.used).toBe(20);
    expect(refusal.limit).toBe(20);
  });

  it('never exceeds the ceiling under concurrent requests', async () => {
    const userId = await createUser('Burst');
    const attempts = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        consumeUsage(db, {
          subject: subject(userId),
          metric: 'auriela_turns',
          limit: 3,
          period: PERIOD,
          idempotencyKey: `auriela:${userId}:race:${index}`,
          now: NOW,
        }),
      ),
    );

    expect(attempts.filter((outcome) => outcome.ok)).toHaveLength(3);
    const used = await countLiveUsage(db, {
      subject: subject(userId),
      metric: 'auriela_turns',
      now: NOW,
    });
    expect(used).toBe(3);
  });

  it('gives the turn back when the provider call fails', async () => {
    const userId = await createUser('Failed call');
    const key = `auriela:${next('msg')}`;

    await consumeUsage(db, {
      subject: subject(userId),
      metric: 'auriela_turns',
      limit: 20,
      period: PERIOD,
      idempotencyKey: key,
      now: NOW,
    });
    expect(
      await countLiveUsage(db, { subject: subject(userId), metric: 'auriela_turns', now: NOW }),
    ).toBe(1);

    expect(await releaseUsage(db, { idempotencyKey: key, now: NOW })).toBe(true);
    expect(
      await countLiveUsage(db, { subject: subject(userId), metric: 'auriela_turns', now: NOW }),
    ).toBe(0);

    // Releasing twice is harmless and cannot drive the counter below zero.
    expect(await releaseUsage(db, { idempotencyKey: key, now: NOW })).toBe(false);
  });

  it('refuses when the plan does not include the metric at all', async () => {
    const userId = await createUser('Not included');
    const outcome = await consumeUsage(db, {
      subject: subject(userId),
      metric: 'auriela_turns',
      limit: undefined,
      period: PERIOD,
      idempotencyKey: `auriela:${userId}:none`,
      now: NOW,
    });
    expect(outcome).toEqual({ ok: false, code: 'not_included' });
  });
});

describe('organisation seats', () => {
  it('refuses an invitation beyond a five-seat plan', async () => {
    const ownerId = await createUser('Seat owner');
    const organisationId = await createOrganisation(ownerId);
    await subscribe('business', { organisationId }, LIVE);

    for (let index = 0; index < 4; index += 1) {
      await addMember(organisationId, await createUser(`Seat ${index}`));
    }

    const actor = await actorFor(ownerId);
    expect(
      await countLiveUsage(db, {
        subject: { type: 'organisation', id: organisationId },
        metric: 'organisation_seats',
      }),
    ).toBe(5);

    const refusal = await inviteMember(db, {
      actor,
      organisationId,
      values: { email: 'sixth@example.test', role: 'member' },
      now: LIVE,
    });

    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.code).toBe('limit_reached');
    expect(refusal.seats).toEqual({ used: 5, limit: 5 });

    const invitations = await db
      .select({ id: organisationInvitations.id })
      .from(organisationInvitations)
      .where(eq(organisationInvitations.organisationId, organisationId));
    expect(invitations).toHaveLength(0);
  });

  it('counts a pending invitation against the seat', async () => {
    const ownerId = await createUser('Invite owner');
    const organisationId = await createOrganisation(ownerId);
    await subscribe('business', { organisationId }, LIVE);
    const actor = await actorFor(ownerId);

    for (let index = 0; index < 4; index += 1) {
      const outcome = await inviteMember(db, {
        actor,
        organisationId,
        values: { email: `pending-${index}@example.test`, role: 'member' },
        now: LIVE,
      });
      expect(outcome.ok, `invitation ${index + 1}`).toBe(true);
    }

    const overflow = await inviteMember(db, {
      actor,
      organisationId,
      values: { email: 'one-too-many@example.test', role: 'member' },
      now: LIVE,
    });
    expect(overflow.ok).toBe(false);
    if (overflow.ok) return;
    expect(overflow.code).toBe('limit_reached');
  });

  it('leaves an organisation without a subscription uncapped', async () => {
    const ownerId = await createUser('Free org owner');
    const organisationId = await createOrganisation(ownerId);
    const actor = await actorFor(ownerId);

    for (let index = 0; index < 6; index += 1) {
      const outcome = await inviteMember(db, {
        actor,
        organisationId,
        values: { email: `free-${index}@example.test`, role: 'member' },
        now: LIVE,
      });
      expect(outcome.ok, `invitation ${index + 1}`).toBe(true);
    }
  });
});

describe('usage summary', () => {
  it('reports the personal allowances with live figures', async () => {
    const userId = await createUser('Summary');
    const actor = await actorFor(userId);
    const savedOutcome = await toggleSavedOpportunity(db, {
      actor,
      opportunityId: (await publishedOpportunity()).id,
      save: true,
      now: NOW,
    });
    expect(savedOutcome.ok).toBe(true);

    const summary = await loadUsageSummary(db, { userId, now: NOW });
    expect(summary.scope).toEqual({ type: 'user', id: userId });
    expect(summary.personal.plan.code).toBe('free');

    const saved = summary.items.find((item) => item.metric === 'saved_opportunities');
    expect(saved).toMatchObject({ used: 1, limit: 10, remaining: 9, derived: true });

    const turns = summary.items.find((item) => item.metric === 'auriela_turns');
    expect(turns).toMatchObject({ used: 0, limit: 20, derived: false });
    expect(turns?.periodEnd.toISOString()).toBe(PERIOD.end.toISOString());
  });

  it('reports shared organisation figures when an organisation is in scope', async () => {
    const ownerId = await createUser('Org summariser');
    const organisationId = await createOrganisation(ownerId);
    await subscribe('enterprise', { organisationId });

    const summary = await loadUsageSummary(db, {
      userId: ownerId,
      organisationId,
      now: NOW,
    });

    expect(summary.scope).toEqual({ type: 'organisation', id: organisationId });
    expect(summary.items.map((item) => item.metric)).toEqual([
      'active_applications',
      'auriela_turns',
      'organisation_seats',
    ]);
    const seats = summary.items.find((item) => item.metric === 'organisation_seats');
    expect(seats).toMatchObject({ used: 1, limit: 20 });
  });
});

describe('contact sales enquiries', () => {
  it('stores an enquiry without activating anything', async () => {
    const outcome = await submitSalesEnquiry(db, {
      raw: {
        name: 'Ada Obi',
        email: 'ADA@example.test',
        organisationName: 'Ada Health',
        countryCode: 'ng',
        organisationType: 'Hospital or healthcare',
        planInterest: 'custom',
        seats: '25',
        message: 'We need the provider portal.',
      },
      ipHash: 'ip-hash-1',
      now: NOW,
    });

    expect(outcome.ok).toBe(true);
    const rows = await db
      .select()
      .from(salesEnquiries)
      .where(eq(salesEnquiries.email, 'ada@example.test'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Ada Obi',
      countryCode: 'NG',
      seats: 25,
      planInterest: 'custom',
      status: 'new',
      source: 'pricing',
    });
  });

  it('rejects an invalid enquiry with field errors', async () => {
    const outcome = await submitSalesEnquiry(db, {
      raw: { name: 'A', email: 'not-an-email' },
      ipHash: 'ip-hash-2',
      now: NOW,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe('validation');
    if (outcome.code !== 'validation') return;
    expect(outcome.fieldErrors.email?.length).toBe(1);
  });

  it('rate limits the public form per address', async () => {
    const ipHash = `ip-${next('limit')}`;
    const submit = () =>
      submitSalesEnquiry(db, {
        raw: { name: 'Rate Limited', email: `${next('sales')}@example.test` },
        ipHash,
        now: NOW,
      });

    expect((await submit()).ok).toBe(true);
    expect((await submit()).ok).toBe(true);
    expect((await submit()).ok).toBe(true);

    const blocked = await submit();
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.code).toBe('rate_limited');
  });
});
