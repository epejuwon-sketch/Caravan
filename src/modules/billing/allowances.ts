import { and, desc, eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { organisationMembers, subscriptionPlans, subscriptions } from '@/server/db/schema';
import type { UsageMetric } from '@/server/db/schema/enums';
import { getEffectiveEntitlements, type EffectiveEntitlements } from './entitlements';
import { isSubscriptionEntitled } from './lifecycle';
import {
  calendarMonthPeriod,
  usagePeriodFor,
  usageSnapshot,
  type UsagePeriod,
  type UsageSnapshot,
  type UsageSubject,
} from './usage';

/**
 * Which allowance a piece of usage draws on.
 *
 * A person's own plan governs their personal work. An organisation's plan
 * governs work done inside that organisation, and — because a seat is what the
 * organisation is paying for — raises the personal ceilings of its members to at
 * least the organisation's figure. That rule is what makes "Business: 250 saved
 * opportunities" mean something to the fifth member of a team.
 *
 * Where a plan's allowance is shared (AURIELA turns on organisation plans), the
 * organisation's counter is consumed, so five members cannot each take the full
 * monthly allowance.
 */
export type Allowance = {
  metric: UsageMetric;
  subject: UsageSubject;
  /** `undefined` means the capability is not included at all. */
  limit: number | null | undefined;
  period: UsagePeriod;
  planCode: string;
  shared: boolean;
};

export type PlanContexts = {
  personal: EffectiveEntitlements;
  /** The organisation in context, or the best paid organisation the user belongs to. */
  organisation: EffectiveEntitlements | null;
};

/**
 * Personal plan plus the organisation plan that applies to this person.
 *
 * When an organisation is named, only that organisation counts. Otherwise the
 * best paid organisation the person actively belongs to is used, which is what
 * a personal save or a personal application draws on.
 */
export async function resolvePlanContexts(
  db: AppDatabase,
  input: { userId: string; organisationId?: string | null; now?: Date },
): Promise<PlanContexts> {
  const now = input.now ?? new Date();
  const personal = await getEffectiveEntitlements(db, { userId: input.userId, now });

  if (input.organisationId) {
    const organisation = await getEffectiveEntitlements(db, {
      organisationId: input.organisationId,
      now,
    });
    return { personal, organisation };
  }

  const memberships = await db
    .select({ organisationId: organisationMembers.organisationId })
    .from(organisationMembers)
    .where(
      and(eq(organisationMembers.userId, input.userId), eq(organisationMembers.status, 'active')),
    );

  if (memberships.length === 0) return { personal, organisation: null };

  const rows = await db
    .select({ subscription: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(
      and(
        eq(subscriptions.scope, 'organisation'),
        inArray(
          subscriptions.organisationId,
          memberships.map((row) => row.organisationId),
        ),
      ),
    )
    .orderBy(desc(subscriptionPlans.sortOrder));

  const best = rows.find((row) =>
    isSubscriptionEntitled(
      {
        status: row.subscription.status,
        currentPeriodEnd: row.subscription.currentPeriodEnd,
        graceEndsAt: row.subscription.graceEndsAt,
      },
      now,
    ),
  );

  if (!best) return { personal, organisation: null };

  return {
    personal,
    organisation: {
      plan: {
        planId: best.plan.id,
        code: best.plan.code,
        tier: best.plan.tier,
        name: best.plan.name,
        description: best.plan.description,
        source: 'subscription',
        subscriptionId: best.subscription.id,
        status: best.subscription.status,
        interval: best.subscription.interval,
        currentPeriodStart: best.subscription.currentPeriodStart,
        currentPeriodEnd: best.subscription.currentPeriodEnd,
        cancelAtPeriodEnd: best.subscription.cancelAtPeriodEnd,
        priceMinor: best.subscription.priceMinor,
        currencyCode: best.subscription.currencyCode,
      },
      entitlements: Array.isArray(best.plan.entitlements) ? best.plan.entitlements : [],
      limits: best.plan.limits ?? {},
      fromSubscription: true,
    },
  };
}

function highest(
  a: number | null | undefined,
  b: number | null | undefined,
): number | null | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (a === null || b === null) return null;
  return Math.max(a, b);
}

function periodFor(effective: EffectiveEntitlements, now: Date): UsagePeriod {
  return usagePeriodFor(
    {
      currentPeriodStart: effective.plan.currentPeriodStart,
      currentPeriodEnd: effective.plan.currentPeriodEnd,
    },
    now,
  );
}

/**
 * Saved opportunities are personal rows, so they are counted per person; the
 * ceiling is the better of the personal plan and the organisation plan.
 */
export function savedOpportunityAllowance(
  contexts: PlanContexts,
  userId: string,
  now: Date,
): Allowance {
  const personalLimit = contexts.personal.limits.savedOpportunities;
  const organisationLimit = contexts.organisation?.limits.savedOpportunities;
  const useOrganisation = (organisationLimit ?? -1) > (personalLimit ?? -1);
  const source = useOrganisation ? contexts.organisation! : contexts.personal;

  return {
    metric: 'saved_opportunities',
    subject: { type: 'user', id: userId },
    limit: highest(personalLimit, organisationLimit),
    period: periodFor(source, now),
    planCode: source.plan.code,
    shared: false,
  };
}

/**
 * Applications started inside an organisation draw on the organisation's
 * allowance and are shared by the team. A personal application draws on the
 * person's own ceiling.
 */
export function applicationAllowance(
  contexts: PlanContexts,
  userId: string,
  organisationId: string | null | undefined,
  now: Date,
): Allowance {
  if (organisationId && contexts.organisation) {
    return {
      metric: 'active_applications',
      subject: { type: 'organisation', id: organisationId },
      limit: contexts.organisation.limits.activeApplications,
      period: periodFor(contexts.organisation, now),
      planCode: contexts.organisation.plan.code,
      shared: true,
    };
  }

  const organisationLimit = contexts.organisation?.limits.activeApplications;
  const personalLimit = contexts.personal.limits.activeApplications;
  const useOrganisation = (organisationLimit ?? -1) > (personalLimit ?? -1);
  const source = useOrganisation ? contexts.organisation! : contexts.personal;

  return {
    metric: 'active_applications',
    subject: { type: 'user', id: userId },
    limit: highest(personalLimit, organisationLimit),
    period: periodFor(source, now),
    planCode: source.plan.code,
    shared: false,
  };
}

/**
 * AURIELA turns are shared on organisation plans: the organisation's counter is
 * consumed, so a team cannot each spend the full monthly figure. The scope with
 * the larger allowance wins, so a Pro member of a Starter organisation keeps
 * their own better allowance.
 */
export function aurielaAllowance(
  contexts: PlanContexts,
  userId: string,
  organisationId: string | null | undefined,
  now: Date,
): Allowance {
  const personalLimit = contexts.personal.limits.aurielaTurnsPerMonth;
  const organisationLimit = contexts.organisation?.limits.aurielaTurnsPerMonth;

  if (
    organisationId &&
    contexts.organisation &&
    (organisationLimit ?? -1) > (personalLimit ?? -1)
  ) {
    return {
      metric: 'auriela_turns',
      subject: { type: 'organisation', id: organisationId },
      limit: organisationLimit,
      period: periodFor(contexts.organisation, now),
      planCode: contexts.organisation.plan.code,
      shared: true,
    };
  }

  return {
    metric: 'auriela_turns',
    subject: { type: 'user', id: userId },
    limit: personalLimit,
    period: periodFor(contexts.personal, now),
    planCode: contexts.personal.plan.code,
    shared: false,
  };
}

/**
 * Seats belong to an organisation plan. An organisation with no subscription
 * has no seat ceiling in this build: the platform has always let a free
 * organisation hold members, and retro-fitting a cap would remove access from
 * existing teams rather than sell them an upgrade.
 */
export function seatAllowance(
  contexts: PlanContexts,
  organisationId: string,
  now: Date,
): Allowance | null {
  if (!contexts.organisation?.fromSubscription) return null;

  return {
    metric: 'organisation_seats',
    subject: { type: 'organisation', id: organisationId },
    limit: contexts.organisation.limits.organisationSeats,
    period: calendarMonthPeriod(now),
    planCode: contexts.organisation.plan.code,
    shared: true,
  };
}

export type UsageSummary = {
  scope: UsageSubject;
  personal: EffectiveEntitlements;
  organisation: EffectiveEntitlements | null;
  items: UsageSnapshot[];
};

/**
 * Every allowance that applies to one scope, with live usage.
 *
 * A personal view shows the person's saves, their personal applications and
 * their AURIELA turns. An organisation view shows the team's shared figures and
 * the seats in use. Nothing here writes; it is the read side of the metering.
 */
export async function loadUsageSummary(
  db: AppDatabase,
  input: { userId: string; organisationId?: string | null; now?: Date },
): Promise<UsageSummary> {
  const now = input.now ?? new Date();
  const contexts = await resolvePlanContexts(db, {
    userId: input.userId,
    organisationId: input.organisationId ?? null,
    now,
  });

  if (input.organisationId && contexts.organisation) {
    const organisation = contexts.organisation;
    const period = periodFor(organisation, now);
    const items = await Promise.all([
      usageSnapshot(db, {
        subject: { type: 'organisation', id: input.organisationId },
        metric: 'active_applications',
        limit: organisation.limits.activeApplications,
        period,
        now,
      }),
      usageSnapshot(db, {
        subject: { type: 'organisation', id: input.organisationId },
        metric: 'auriela_turns',
        limit: organisation.limits.aurielaTurnsPerMonth,
        period,
        now,
      }),
      usageSnapshot(db, {
        subject: { type: 'organisation', id: input.organisationId },
        metric: 'organisation_seats',
        limit: organisation.limits.organisationSeats,
        period: calendarMonthPeriod(now),
        now,
      }),
    ]);

    return {
      scope: { type: 'organisation', id: input.organisationId },
      personal: contexts.personal,
      organisation,
      items,
    };
  }

  const saved = savedOpportunityAllowance(contexts, input.userId, now);
  const applications = applicationAllowance(contexts, input.userId, null, now);
  const auriela = aurielaAllowance(contexts, input.userId, null, now);

  const items = await Promise.all([
    usageSnapshot(db, {
      subject: saved.subject,
      metric: saved.metric,
      limit: saved.limit,
      period: saved.period,
      now,
    }),
    usageSnapshot(db, {
      subject: applications.subject,
      metric: applications.metric,
      limit: applications.limit,
      period: applications.period,
      now,
    }),
    usageSnapshot(db, {
      subject: auriela.subject,
      metric: auriela.metric,
      limit: auriela.limit,
      period: auriela.period,
      now,
    }),
  ]);

  return {
    scope: { type: 'user', id: input.userId },
    personal: contexts.personal,
    organisation: contexts.organisation,
    items,
  };
}
