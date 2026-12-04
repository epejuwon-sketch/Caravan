import "server-only";

import { and, count, desc, eq, isNotNull, notInArray, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  applications,
  organisationMemberships,
  planEntitlements,
  planVersions,
  plans,
  readinessAssessments,
  subscriptions,
  usageEvents,
  type PlanEntitlement,
  type PlanVersion,
  type Subscription,
} from "@/modules/database/schema";

import {
  resolveBillingSubject,
  resolveUsageSubject,
  type BillingSubject,
} from "../access";
import { canConsume, decisionFor, evaluateEntitlements } from "./evaluate";
import type { EntitlementKey } from "./catalog";
import { findFreePlan } from "../plans/service";

/**
 * Server-side entitlement resolution.
 *
 * Every check reads the same evaluation: the subscription that is live for the
 * subject, the plan version that subscription (or the Free plan) points at, and
 * usage counted from real records. Nothing here trusts the client, and a
 * missing subscription falls back to the Free plan rather than to an error, so
 * an expired customer keeps reading their own data.
 */

export interface EntitlementSnapshot {
  readonly subject: BillingSubject;
  readonly access: ReturnType<typeof evaluateEntitlements>["access"];
  readonly plan: { readonly slug: string; readonly name: string } | null;
  readonly planVersionId: string | null;
  readonly subscription: Subscription | null;
  readonly decisions: ReturnType<typeof evaluateEntitlements>["decisions"];
  readonly warnings: readonly string[];
}

const TERMINAL_APPLICATION_STATUSES = ["closed", "withdrawn", "rejected"] as const;

/** The live subscription for a subject, newest first. */
export async function findLiveSubscription(
  db: Database,
  subject: BillingSubject,
): Promise<Subscription | null> {
  const condition =
    subject.kind === "user"
      ? eq(subscriptions.ownerUserId, subject.userId!)
      : eq(subscriptions.ownerOrganisationId, subject.organisationId!);
  const rows = await db
    .select()
    .from(subscriptions)
    .where(condition)
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

async function countUsage(
  db: Database,
  subject: BillingSubject,
  planVersionId: string | null,
): Promise<Record<string, number>> {
  const ownerCondition =
    subject.kind === "user"
      ? eq(applications.ownerUserId, subject.userId!)
      : eq(applications.ownerOrganisationId, subject.organisationId!);

  const [applicationRows, readinessRows, organisationRows, seatRows, eventRows] =
    await Promise.all([
      db
        .select({ value: count() })
        .from(applications)
        .where(
          and(
            ownerCondition,
            notInArray(applications.status, [...TERMINAL_APPLICATION_STATUSES]),
          ),
        ),
      subject.kind === "user"
        ? db
            .select({ value: count() })
            .from(readinessAssessments)
            .where(eq(readinessAssessments.userId, subject.userId!))
        : db
            .select({ value: count() })
            .from(readinessAssessments)
            .where(eq(readinessAssessments.organisationId, subject.organisationId!)),
      subject.kind === "user"
        ? db
            .select({ value: count() })
            .from(organisationMemberships)
            .where(
              and(
                eq(organisationMemberships.userId, subject.userId!),
                eq(organisationMemberships.role, "owner"),
                eq(organisationMemberships.status, "active"),
              ),
            )
        : Promise.resolve([{ value: 1 }]),
      subject.kind === "user"
        ? Promise.resolve([{ value: 1 }])
        : db
            .select({ value: count() })
            .from(organisationMemberships)
            .where(
              and(
                eq(organisationMemberships.organisationId, subject.organisationId!),
                eq(organisationMemberships.status, "active"),
              ),
            ),
      planVersionId
        ? db
            .select({
              feature: usageEvents.feature,
              value: sql<number>`sum(${usageEvents.quantity})`,
            })
            .from(usageEvents)
            .where(
              and(
                eq(
                  subject.kind === "user"
                    ? usageEvents.ownerUserId
                    : usageEvents.ownerOrganisationId,
                  subject.kind === "user" ? subject.userId! : subject.organisationId!,
                ),
                eq(usageEvents.planVersionId, planVersionId),
              ),
            )
            .groupBy(usageEvents.feature)
        : Promise.resolve([]),
    ]);

  const usage: Record<string, number> = {
    "applications.active": Number(applicationRows[0]?.value ?? 0),
    "readiness.assessments": Number(readinessRows[0]?.value ?? 0),
    "organisations.active": Number(organisationRows[0]?.value ?? 0),
    "organisation.seats": Number(seatRows[0]?.value ?? 0),
  };

  const featureToKey: Record<string, EntitlementKey> = {
    saved_opportunity: "opportunities.saved",
    report_export: "export.data",
  };
  for (const row of eventRows as Array<{ feature: string; value: number }>) {
    const key = featureToKey[row.feature];
    if (key) usage[key] = Number(row.value);
  }
  return usage;
}

export interface ResolvedEntitlements {
  readonly subscription: Subscription | null;
  readonly planVersion: PlanVersion | null;
  readonly entitlements: readonly PlanEntitlement[];
  readonly usage: Readonly<Record<string, number>>;
  readonly snapshot: EntitlementSnapshot;
}

export async function resolveEntitlements(
  db: Database,
  subject: BillingSubject,
  now: Date = new Date(),
): Promise<ResolvedEntitlements> {
  const subscription = await findLiveSubscription(db, subject);

  let planVersion: PlanVersion | null = null;
  let planSlug: string | null = null;
  let planName: string | null = null;

  if (subscription) {
    const row = await db.query.planVersions.findFirst({
      where: eq(planVersions.id, subscription.planVersionId),
    });
    if (row) {
      planVersion = row;
      planSlug =
        (await db.query.plans.findFirst({ where: eq(plans.id, row.planId) }))?.slug ??
        null;
      planName = row.name;
    }
  }

  if (!planVersion) {
    const free = await findFreePlan(db);
    if (free) {
      planVersion = free.version;
      planSlug = free.plan.slug;
      planName = free.version.name;
    }
  }

  const entitlements = planVersion
    ? await db
        .select()
        .from(planEntitlements)
        .where(eq(planEntitlements.planVersionId, planVersion.id))
    : [];

  const usage = await countUsage(db, subject, planVersion?.id ?? null);

  const evaluation = evaluateEntitlements({
    plan: planSlug && planName ? { slug: planSlug, name: planName } : null,
    entitlements: entitlements.map((row) => ({
      featureKey: row.featureKey,
      enabled: row.enabled,
      limitValue: row.limitValue,
    })),
    usage,
    subscription: subscription
      ? {
          status: subscription.status,
          source: subscription.source,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          currentPeriodEnd: subscription.currentPeriodEnd,
          trialEndsAt: subscription.trialEndsAt,
        }
      : null,
    now,
  });

  return {
    subscription,
    planVersion,
    entitlements,
    usage,
    snapshot: {
      subject,
      access: evaluation.access,
      plan: evaluation.plan,
      planVersionId: planVersion?.id ?? null,
      subscription,
      decisions: evaluation.decisions,
      warnings: evaluation.warnings,
    },
  };
}

export async function getEntitlementSnapshot(
  db: Database,
  actor: Actor,
  options: { readonly organisationId?: string | null | undefined } = {},
): Promise<EntitlementSnapshot> {
  const subject = await resolveBillingSubject(db, actor, options);
  return (await resolveEntitlements(db, subject)).snapshot;
}

/**
 * Throws a 403 that explains the limit, rather than a generic refusal. Reads are
 * never gated, so an exhausted customer still sees everything they already have.
 */
export async function requireEntitlement(
  db: Database,
  actor: Actor,
  key: EntitlementKey,
  options: {
    readonly organisationId?: string | null | undefined;
    readonly quantity?: number;
  } = {},
): Promise<EntitlementSnapshot> {
  const subject = await resolveUsageSubject(db, actor, {
    organisationId: options.organisationId,
  });
  const resolved = await resolveEntitlements(db, subject);
  const decision = decisionFor(
    {
      access: resolved.snapshot.access,
      plan: resolved.snapshot.plan,
      decisions: resolved.snapshot.decisions,
      warnings: resolved.snapshot.warnings,
    },
    key,
  );

  if (!canConsume(decision, options.quantity ?? 1)) {
    throw new AppError(decision.reason, {
      code: "FORBIDDEN",
      details: {
        feature: key,
        limit: decision.limit,
        used: decision.used,
        remaining: decision.remaining,
        upgradeRequired: decision.upgradeRequired,
        access: resolved.snapshot.access,
      },
    });
  }
  return resolved.snapshot;
}

/** Records the plan context on a usage event without trusting the caller. */
export async function planContextFor(
  db: Database,
  subject: BillingSubject,
): Promise<{ subscriptionId: string | null; planVersionId: string | null }> {
  const subscription = await findLiveSubscription(db, subject);
  return {
    subscriptionId: subscription?.id ?? null,
    planVersionId: subscription?.planVersionId ?? null,
  };
}

/** Members whose seat counts against a seat limit, for the billing screen. */
export async function countActiveSeats(
  db: Database,
  organisationId: string,
): Promise<number> {
  const rows = await db
    .select({ value: count() })
    .from(organisationMemberships)
    .where(
      and(
        eq(organisationMemberships.organisationId, organisationId),
        eq(organisationMemberships.status, "active"),
        isNotNull(organisationMemberships.userId),
      ),
    );
  return Number(rows[0]?.value ?? 0);
}
