import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  organisationInvitations,
  organisationMembers,
  savedOpportunities,
  usageCounters,
  usageEvents,
} from '@/server/db/schema';
import type { UsageMetric, UsageSubjectType } from '@/server/db/schema/enums';

/**
 * Usage accounting for plan allowances.
 *
 * Two kinds of usage exist and they are counted differently on purpose:
 *
 * - **Metered** (`auriela_turns`): an action that happens once and cannot be
 *   derived from stored state, so it is written to `usage_events` and counted
 *   in `usage_counters`.
 * - **State-derived** (`saved_opportunities`, `active_applications`,
 *   `organisation_seats`): the rows themselves are the record. A counter would
 *   drift as soon as somebody deleted or archived one, so the live count is
 *   read inside the same transaction that would add a row.
 *
 * Every stored timestamp is UTC. Dates are formatted for display only.
 */

export type UsageSubject = { type: UsageSubjectType; id: string };

export type UsagePeriod = { start: Date; end: Date };

/** Application states that occupy an allowance slot. Finished ones do not. */
export const ACTIVE_APPLICATION_STATUSES = [
  'draft',
  'preparing',
  'ready_for_review',
  'submitted',
  'under_review',
  'shortlisted',
] as const;

/** The calendar month in UTC, used when no subscription period applies. */
export function calendarMonthPeriod(now: Date): UsagePeriod {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

/**
 * The period a metered allowance resets on.
 *
 * A subscription's own period wins, so a plan that started mid-month is not
 * reset again on the 1st. Without a subscription the free allowance resets with
 * the UTC calendar month.
 */
export function usagePeriodFor(
  subscription: { currentPeriodStart: Date | null; currentPeriodEnd: Date | null } | null,
  now: Date,
): UsagePeriod {
  if (subscription?.currentPeriodStart && subscription.currentPeriodEnd) {
    return { start: subscription.currentPeriodStart, end: subscription.currentPeriodEnd };
  }
  return calendarMonthPeriod(now);
}

export type UsageSnapshot = {
  metric: UsageMetric;
  subject: UsageSubject;
  used: number;
  /** Null means the plan publishes no ceiling. `undefined` means not included. */
  limit: number | null | undefined;
  remaining: number | null;
  periodStart: Date;
  periodEnd: Date;
  /** True when the figure comes from a live count rather than a counter row. */
  derived: boolean;
};

function remainingFor(used: number, limit: number | null | undefined): number | null {
  if (limit === undefined) return 0;
  if (limit === null) return null;
  return Math.max(0, limit - used);
}

/** Number of rows that currently occupy a state-derived allowance. */
export async function countLiveUsage(
  db: AppDatabase,
  input: { subject: UsageSubject; metric: UsageMetric; now?: Date },
): Promise<number> {
  const { subject, metric } = input;

  if (metric === 'saved_opportunities') {
    if (subject.type !== 'user') return 0;
    const [row] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(savedOpportunities)
      .where(eq(savedOpportunities.userId, subject.id));
    return Number(row?.total ?? 0);
  }

  if (metric === 'active_applications') {
    const filter =
      subject.type === 'organisation'
        ? eq(applications.organisationId, subject.id)
        : and(eq(applications.applicantUserId, subject.id), isNull(applications.organisationId));
    const [row] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(applications)
      .where(
        and(
          filter,
          isNull(applications.deletedAt),
          inArray(applications.status, [...ACTIVE_APPLICATION_STATUSES]),
        ),
      );
    return Number(row?.total ?? 0);
  }

  if (metric === 'organisation_seats') {
    if (subject.type !== 'organisation') return 0;
    const [members] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.organisationId, subject.id),
          eq(organisationMembers.status, 'active'),
        ),
      );
    const [invites] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(organisationInvitations)
      .where(
        and(
          eq(organisationInvitations.organisationId, subject.id),
          eq(organisationInvitations.status, 'pending'),
        ),
      );
    // An invitation reserves a seat: the alternative is inviting ten people into
    // a five-seat plan and discovering it only when they accept.
    return Number(members?.total ?? 0) + Number(invites?.total ?? 0);
  }

  // auriela_turns is metered; the counter is the record.
  const counter = await readCounter(db, {
    subject,
    metric,
    period: calendarMonthPeriod(input.now ?? new Date()),
  });
  return counter?.used ?? 0;
}

/** Anything that can run a select: the pool or a transaction handle. */
export type DbReader = Pick<AppDatabase, 'select'>;

async function readCounter(
  db: DbReader,
  input: { subject: UsageSubject; metric: UsageMetric; period: UsagePeriod },
) {
  const [row] = await db
    .select()
    .from(usageCounters)
    .where(
      and(
        eq(usageCounters.subjectType, input.subject.type),
        eq(usageCounters.subjectId, input.subject.id),
        eq(usageCounters.metric, input.metric),
        eq(usageCounters.periodStart, input.period.start),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Current usage against one allowance, read-only. */
export async function usageSnapshot(
  db: AppDatabase,
  input: {
    subject: UsageSubject;
    metric: UsageMetric;
    limit: number | null | undefined;
    period: UsagePeriod;
    now?: Date;
  },
): Promise<UsageSnapshot> {
  const derived = input.metric !== 'auriela_turns';
  const used = derived
    ? await countLiveUsage(db, { subject: input.subject, metric: input.metric, now: input.now })
    : ((
        await readCounter(db, {
          subject: input.subject,
          metric: input.metric,
          period: input.period,
        })
      )?.used ?? 0);

  return {
    metric: input.metric,
    subject: input.subject,
    used,
    limit: input.limit,
    remaining: remainingFor(used, input.limit),
    periodStart: input.period.start,
    periodEnd: input.period.end,
    derived,
  };
}

export type ConsumeResult =
  | { ok: true; used: number; limit: number | null; duplicate: boolean }
  | { ok: false; code: 'not_included' }
  | { ok: false; code: 'limit_reached'; used: number; limit: number };

class LimitReached extends Error {
  constructor(
    readonly used: number,
    readonly limit: number,
  ) {
    super('limit_reached');
    this.name = 'LimitReached';
  }
}

/**
 * Takes one unit of a metered allowance.
 *
 * The increment is a conditional update, so the ceiling holds under concurrency
 * without application-level locking: two simultaneous requests cannot both take
 * the last unit. The event row and the counter move in one transaction, and the
 * idempotency key makes a retried request a no-op rather than a second charge.
 */
export async function consumeUsage(
  db: AppDatabase,
  input: {
    subject: UsageSubject;
    metric: UsageMetric;
    /** `undefined` = not included in the plan; `null` = no published ceiling. */
    limit: number | null | undefined;
    period: UsagePeriod;
    idempotencyKey: string;
    metadata?: Record<string, unknown>;
    now?: Date;
  },
): Promise<ConsumeResult> {
  if (input.limit === undefined) return { ok: false, code: 'not_included' };

  const now = input.now ?? new Date();
  const limit = input.limit;

  try {
    return await db.transaction(async (tx) => {
      await tx
        .insert(usageCounters)
        .values({
          subjectType: input.subject.type,
          subjectId: input.subject.id,
          metric: input.metric,
          periodStart: input.period.start,
          periodEnd: input.period.end,
          used: 0,
          limitSnapshot: limit,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            usageCounters.subjectType,
            usageCounters.subjectId,
            usageCounters.metric,
            usageCounters.periodStart,
          ],
          set: { limitSnapshot: limit, periodEnd: input.period.end, updatedAt: now },
        });

      const counter = await readCounter(tx, {
        subject: input.subject,
        metric: input.metric,
        period: input.period,
      });
      if (!counter) throw new Error('usage counter missing after upsert');

      if (limit !== null && counter.used >= limit) throw new LimitReached(counter.used, limit);

      const inserted = await tx
        .insert(usageEvents)
        .values({
          subjectType: input.subject.type,
          subjectId: input.subject.id,
          metric: input.metric,
          periodStart: input.period.start,
          quantity: 1,
          idempotencyKey: input.idempotencyKey,
          metadata: input.metadata ?? {},
          occurredAt: now,
        })
        .onConflictDoNothing({ target: usageEvents.idempotencyKey })
        .returning({ id: usageEvents.id });

      if (inserted.length === 0) {
        return { ok: true as const, used: counter.used, limit, duplicate: true };
      }

      const [after] = await tx
        .update(usageCounters)
        .set({ used: sql`${usageCounters.used} + 1`, updatedAt: now })
        .where(
          and(
            eq(usageCounters.id, counter.id),
            limit === null ? undefined : sql`${usageCounters.used} < ${limit}`,
          ),
        )
        .returning({ used: usageCounters.used });

      if (!after) {
        // An unlimited counter has no ceiling, so this only happens when the
        // guard in the where-clause refused the increment.
        if (limit === null) throw new Error('usage counter did not increment');
        throw new LimitReached(counter.used, limit);
      }

      return { ok: true as const, used: after.used, limit, duplicate: false };
    });
  } catch (error) {
    if (error instanceof LimitReached) {
      return { ok: false, code: 'limit_reached', used: error.used, limit: error.limit };
    }
    throw error;
  }
}

/**
 * Gives back one unit that was reserved but not used — the release half of
 * reserve-then-release. A failed provider call must not cost the user a turn.
 */
export async function releaseUsage(
  db: AppDatabase,
  input: { idempotencyKey: string; now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(usageEvents)
      .where(eq(usageEvents.idempotencyKey, input.idempotencyKey))
      .returning({
        subjectType: usageEvents.subjectType,
        subjectId: usageEvents.subjectId,
        metric: usageEvents.metric,
        periodStart: usageEvents.periodStart,
        quantity: usageEvents.quantity,
      });

    if (!removed) return false;

    await tx
      .update(usageCounters)
      .set({ used: sql`greatest(${usageCounters.used} - ${removed.quantity}, 0)`, updatedAt: now })
      .where(
        and(
          eq(usageCounters.subjectType, removed.subjectType),
          eq(usageCounters.subjectId, removed.subjectId),
          eq(usageCounters.metric, removed.metric),
          eq(usageCounters.periodStart, removed.periodStart),
        ),
      );

    return true;
  });
}

/**
 * Runs `fn` while holding a row lock on the allowance owner.
 *
 * State-derived limits are checked by counting rows, which two concurrent
 * transactions can both do before either inserts. Locking the owner's own row
 * serialises those checks per user or per organisation, without a global lock
 * and without a counter that could drift.
 */
export async function withUsageLock<T>(
  db: AppDatabase,
  subject: UsageSubject,
  fn: (tx: AppDatabase) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    if (subject.type === 'organisation') {
      await tx.execute(sql`select id from organisations where id = ${subject.id} for update`);
    } else {
      await tx.execute(sql`select id from users where id = ${subject.id} for update`);
    }
    return fn(tx as unknown as AppDatabase);
  });
}
