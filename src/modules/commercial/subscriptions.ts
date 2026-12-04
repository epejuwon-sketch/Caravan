import "server-only";

import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { getEnv } from "@/modules/config/env";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { withTransaction } from "@/modules/database/transactions";
import {
  planPrices,
  planVersions,
  plans,
  subscriptionEvents,
  subscriptions,
  type BillingInterval,
  type PaymentProviderKey,
  type PlanPrice,
  type Subscription,
  type SubscriptionEvent,
  type SubscriptionEventKind,
  type SubscriptionStatus,
} from "@/modules/database/schema";

import {
  assertSubscriptionAccess,
  requireCommercialManager,
  resolveBillingSubject,
  type BillingSubject,
} from "./access";
import { toSubscriptionView } from "./dto";
import { addInterval, canTransitionSubscription } from "./lifecycle";
import { findActivePrice, findPlanBySlug } from "./plans/service";

export {
  addInterval,
  canTransitionSubscription,
  SUBSCRIPTION_TRANSITIONS,
} from "./lifecycle";
import { getProviderAdapter, type PaymentProviderAdapter } from "./providers";

/**
 * Subscription lifecycle.
 *
 *   pending → active → past_due → suspended → active
 *        ↘ trial ↗        ↘ cancelled / expired
 *
 * Nothing becomes `active` because a customer clicked a plan. A paid
 * subscription is activated by a verified provider event, and a complimentary
 * one only by a named manager with a written reason. Every transition is
 * written twice: a row in `subscription_events` for the customer's history and
 * an audit event for the platform's.
 */

const MIN_REASON_LENGTH = 10;

function assertReason(reason: string, label = "reason"): string {
  const trimmed = reason.trim();
  if (trimmed.length < MIN_REASON_LENGTH) {
    throw new AppError(`Give a ${label} of at least ${MIN_REASON_LENGTH} characters.`, {
      code: "BAD_REQUEST",
      details: { field: label },
    });
  }
  return trimmed;
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function appendEvent(
  tx: Tx,
  input: {
    subscriptionId: string;
    kind: SubscriptionEventKind;
    fromStatus?: SubscriptionStatus | null;
    toStatus?: SubscriptionStatus | null;
    actorType?: "user" | "system";
    actorUserId?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<void> {
  await tx.insert(subscriptionEvents).values({
    subscriptionId: input.subscriptionId,
    kind: input.kind,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    actorType: input.actorType ?? "user",
    actorUserId: input.actorUserId ?? null,
    reason: input.reason ?? null,
    metadata: input.metadata ?? null,
  });
  await recordAuditEvent(tx, {
    eventType: `commercial.subscription.${input.kind}`,
    entityType: "subscription",
    entityId: input.subscriptionId,
    actorType: input.actorType ?? "user",
    actorUserId: input.actorUserId ?? null,
    metadata: {
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      reason: input.reason ?? null,
      ...(input.metadata ?? {}),
    },
  });
}

async function loadSubscription(db: Database, id: string): Promise<Subscription> {
  const subscription = await db.query.subscriptions.findFirst({
    where: eq(subscriptions.id, id),
  });
  if (!subscription) throw new AppError("Subscription not found.", { code: "NOT_FOUND" });
  return subscription;
}

export async function listSubscriptions(
  db: Database,
  actor: Actor,
  options: { readonly organisationId?: string | null | undefined } = {},
): Promise<readonly Subscription[]> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: options.organisationId,
  });
  return listSubscriptionsForSubject(db, subject);
}

export async function listSubscriptionsForSubject(
  db: Database,
  subject: BillingSubject,
): Promise<readonly Subscription[]> {
  const condition =
    subject.kind === "user"
      ? eq(subscriptions.ownerUserId, subject.userId!)
      : eq(subscriptions.ownerOrganisationId, subject.organisationId!);
  return db
    .select()
    .from(subscriptions)
    .where(condition)
    .orderBy(desc(subscriptions.createdAt));
}

export async function getSubscription(
  db: Database,
  actor: Actor,
  subscriptionId: string,
  options: { readonly organisationId?: string | null | undefined } = {},
): Promise<Subscription> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: options.organisationId,
  });
  const subscription = await loadSubscription(db, subscriptionId);
  assertSubscriptionAccess(subject, subscription);
  return subscription;
}

export async function listSubscriptionEvents(
  db: Database,
  subscriptionId: string,
): Promise<readonly SubscriptionEvent[]> {
  return db
    .select()
    .from(subscriptionEvents)
    .where(eq(subscriptionEvents.subscriptionId, subscriptionId))
    .orderBy(desc(subscriptionEvents.createdAt));
}

export interface StartCheckoutInput {
  readonly planSlug: string;
  readonly interval: BillingInterval;
  readonly currencyCode: string;
  readonly marketCode?: string;
  readonly provider?: PaymentProviderKey;
  readonly organisationId?: string | null | undefined;
}

export interface CheckoutDependencies {
  readonly adapters?: Partial<Record<PaymentProviderKey, PaymentProviderAdapter>>;
  readonly callbackUrl?: string;
}

export interface CheckoutResult {
  readonly subscription: Subscription;
  readonly provider: PaymentProviderKey;
  readonly checkoutUrl: string;
  readonly mode: "test";
}

/**
 * Starts a test-mode checkout for an approved, active price.
 *
 * A draft plan or a price that is not `active` is refused before any provider is
 * contacted, so "not for sale yet" is a real state rather than a page that
 * collects an email and fails later.
 */
export async function startCheckout(
  db: Database,
  actor: Actor,
  input: StartCheckoutInput,
  deps: CheckoutDependencies = {},
): Promise<CheckoutResult> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: input.organisationId,
    manage: true,
  });

  const alreadyLive = await findLive(db, subject);
  if (alreadyLive) {
    throw new AppError("This account already has a live subscription.", {
      code: "CONFLICT",
      details: { subscriptionId: alreadyLive.id },
    });
  }

  const plan = await findPlanBySlug(db, input.planSlug);
  if (!plan) throw new AppError("Plan not found.", { code: "NOT_FOUND" });
  if (plan.plan.status !== "active" || plan.version.status !== "active") {
    throw new AppError("This plan is not on sale yet.", {
      code: "CONFLICT",
      details: { plan: input.planSlug, planStatus: plan.plan.status },
    });
  }

  const offered = await findActivePrice(db, {
    planSlug: input.planSlug,
    interval: input.interval,
    currencyCode: input.currencyCode.toUpperCase(),
    marketCode: input.marketCode ?? "NG",
  });
  if (!offered) {
    throw new AppError(
      "This plan has no approved price for that currency and interval.",
      {
        code: "CONFLICT",
        details: {
          plan: input.planSlug,
          interval: input.interval,
          currency: input.currencyCode.toUpperCase(),
        },
      },
    );
  }

  const provider = input.provider ?? "paystack";
  const adapter = deps.adapters?.[provider] ?? getProviderAdapter(provider);
  const reference = `crv-${randomUUID()}`;
  const appUrl = getEnv("APP_URL") ?? "http://localhost:3000";
  const callbackUrl =
    deps.callbackUrl ??
    `${appUrl.replace(/\/$/, "")}/account/billing?reference=${reference}`;

  const created = await withTransaction(db, async (tx) => {
    const [row] = await tx
      .insert(subscriptions)
      .values({
        ownerUserId: subject.userId,
        ownerOrganisationId: subject.organisationId,
        planId: plan.plan.id,
        planVersionId: plan.version.id,
        priceId: offered.price.id,
        status: "pending",
        source: "paid",
        interval: input.interval,
        currencyCode: offered.price.currencyCode,
        provider,
        providerReference: reference,
        createdByUserId: actor.userId,
      })
      .returning();
    if (!row)
      throw new AppError("Subscription insert returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId: row.id,
      kind: "created",
      toStatus: "pending",
      actorUserId: actor.userId,
      metadata: { planSlug: input.planSlug, priceId: offered.price.id },
    });
    return row;
  });

  try {
    const session = await adapter.createCheckout({
      reference,
      email: actor.email,
      amountMinor: offered.price.amountMinor,
      currencyCode: offered.price.currencyCode,
      planName: plan.version.name,
      callbackUrl,
    });
    await withTransaction(db, async (tx) => {
      await tx
        .update(subscriptions)
        .set({ providerReference: session.reference, updatedAt: new Date() })
        .where(eq(subscriptions.id, created.id));
      await appendEvent(tx, {
        subscriptionId: created.id,
        kind: "checkout_started",
        fromStatus: "pending",
        toStatus: "pending",
        actorUserId: actor.userId,
        metadata: { provider, mode: session.mode },
      });
    });
    return {
      subscription: { ...created, providerReference: session.reference },
      provider,
      checkoutUrl: session.authorizationUrl,
      mode: session.mode,
    };
  } catch (error) {
    await withTransaction(db, async (tx) => {
      await tx
        .update(subscriptions)
        .set({
          status: "cancelled",
          cancelledAt: new Date(),
          endedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.id, created.id));
      await appendEvent(tx, {
        subscriptionId: created.id,
        kind: "cancelled",
        fromStatus: "pending",
        toStatus: "cancelled",
        actorUserId: actor.userId,
        reason: "Checkout could not be started.",
        metadata: { provider },
      });
    });
    throw error;
  }
}

export interface PaymentActivationInput {
  readonly provider: PaymentProviderKey;
  readonly reference: string;
  readonly amountMinor: number;
  readonly currencyCode: string;
}

/**
 * Activates a paid subscription from a verified provider event. The amount and
 * currency must match the price that was agreed; a provider payload is evidence
 * of payment, never permission to change what was bought.
 */
export async function activateSubscriptionFromPayment(
  db: Database,
  input: PaymentActivationInput,
  executor: Database = db,
): Promise<Subscription> {
  return withTransaction(executor, async (tx) => {
    const rows = await tx
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.provider, input.provider),
          eq(subscriptions.providerReference, input.reference),
        ),
      )
      .limit(1);
    const subscription = rows[0];
    if (!subscription) {
      throw new AppError("No subscription matches this payment reference.", {
        code: "NOT_FOUND",
      });
    }
    if (subscription.status === "active") return subscription;
    if (!canTransitionSubscription(subscription.status, "active")) {
      throw new AppError(`A ${subscription.status} subscription cannot be activated.`, {
        code: "CONFLICT",
        details: { status: subscription.status },
      });
    }

    if (subscription.priceId) {
      const price = await tx.query.planPrices.findFirst({
        where: eq(planPrices.id, subscription.priceId),
      });
      if (!price)
        throw new AppError("Subscription price not found.", { code: "NOT_FOUND" });
      if (price.amountMinor !== input.amountMinor) {
        throw new AppError("The paid amount does not match the agreed price.", {
          code: "CONFLICT",
          details: { expected: price.amountMinor, received: input.amountMinor },
        });
      }
      if (price.currencyCode !== input.currencyCode.toUpperCase()) {
        throw new AppError("The paid currency does not match the agreed price.", {
          code: "CONFLICT",
          details: { expected: price.currencyCode, received: input.currencyCode },
        });
      }
    }

    const now = new Date();
    const [updated] = await tx
      .update(subscriptions)
      .set({
        status: "active",
        startedAt: subscription.startedAt ?? now,
        currentPeriodStart: now,
        currentPeriodEnd: addInterval(now, subscription.interval),
        updatedAt: now,
      })
      .where(eq(subscriptions.id, subscription.id))
      .returning();
    if (!updated)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });

    await appendEvent(tx, {
      subscriptionId: subscription.id,
      kind: "activated",
      fromStatus: subscription.status,
      toStatus: "active",
      actorType: "system",
      metadata: { provider: input.provider, reference: input.reference },
    });
    return updated;
  });
}

export interface GrantComplimentaryInput {
  readonly planSlug: string;
  readonly interval: BillingInterval;
  readonly currencyCode: string;
  readonly reason: string;
  readonly organisationId?: string | null | undefined;
  /** Grants to another person. Only a holder of `commercial.manage` reaches here. */
  readonly targetUserId?: string | null | undefined;
}

export async function grantComplimentarySubscription(
  db: Database,
  actor: Actor,
  input: GrantComplimentaryInput,
): Promise<Subscription> {
  const manager = await requireCommercialManager(db, actor);
  const reason = assertReason(input.reason, "grant reason");
  const subject: BillingSubject = input.targetUserId
    ? {
        kind: "user",
        userId: input.targetUserId,
        organisationId: null,
        label: "Personal billing",
      }
    : input.organisationId
      ? {
          kind: "organisation",
          userId: null,
          organisationId: input.organisationId,
          label: "Organisation billing",
        }
      : await resolveBillingSubject(db, actor, { manage: true });

  const plan = await findPlanBySlug(db, input.planSlug);
  if (!plan) throw new AppError("Plan not found.", { code: "NOT_FOUND" });

  const existing = await findLive(db, subject);
  if (existing) {
    throw new AppError("This account already has a live subscription.", {
      code: "CONFLICT",
      details: { subscriptionId: existing.id },
    });
  }

  const now = new Date();
  return withTransaction(db, async (tx) => {
    const [row] = await tx
      .insert(subscriptions)
      .values({
        ownerUserId: subject.userId,
        ownerOrganisationId: subject.organisationId,
        planId: plan.plan.id,
        planVersionId: plan.version.id,
        status: "active",
        source: "complimentary",
        interval: input.interval,
        currencyCode: input.currencyCode.toUpperCase(),
        startedAt: now,
        currentPeriodStart: now,
        currentPeriodEnd: addInterval(now, input.interval),
        grantedByUserId: manager.userId,
        grantReason: reason,
        createdByUserId: manager.userId,
      })
      .returning();
    if (!row)
      throw new AppError("Subscription insert returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId: row.id,
      kind: "complimentary_granted",
      toStatus: "active",
      actorUserId: manager.userId,
      reason,
      metadata: { planSlug: input.planSlug, planStatus: plan.plan.status },
    });
    return row;
  });
}

async function findLive(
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
    .where(and(condition, sql`${subscriptions.status} not in ('cancelled', 'expired')`))
    .limit(1);
  return rows[0] ?? null;
}

export async function revokeComplimentarySubscription(
  db: Database,
  actor: Actor,
  subscriptionId: string,
  reason: string,
): Promise<Subscription> {
  const manager = await requireCommercialManager(db, actor);
  const note = assertReason(reason);

  return withTransaction(db, async (tx) => {
    const subscription = await loadSubscription(tx, subscriptionId);
    if (subscription.source !== "complimentary") {
      throw new AppError("Only a complimentary subscription can be revoked here.", {
        code: "CONFLICT",
        details: { source: subscription.source },
      });
    }
    if (!canTransitionSubscription(subscription.status, "cancelled")) {
      throw new AppError(`A ${subscription.status} subscription cannot be revoked.`, {
        code: "CONFLICT",
      });
    }
    const now = new Date();
    const [updated] = await tx
      .update(subscriptions)
      .set({
        status: "cancelled",
        cancelledAt: now,
        endedAt: now,
        currentPeriodEnd: now,
        cancelAtPeriodEnd: false,
        updatedAt: now,
      })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "complimentary_revoked",
      fromStatus: subscription.status,
      toStatus: "cancelled",
      actorUserId: manager.userId,
      reason: note,
    });
    return updated;
  });
}

export async function suspendSubscription(
  db: Database,
  actor: Actor,
  subscriptionId: string,
  reason: string,
): Promise<Subscription> {
  const manager = await requireCommercialManager(db, actor);
  const note = assertReason(reason);

  return withTransaction(db, async (tx) => {
    const subscription = await loadSubscription(tx, subscriptionId);
    if (!canTransitionSubscription(subscription.status, "suspended")) {
      throw new AppError(`A ${subscription.status} subscription cannot be suspended.`, {
        code: "CONFLICT",
      });
    }
    const now = new Date();
    const [updated] = await tx
      .update(subscriptions)
      .set({ status: "suspended", suspendedAt: now, updatedAt: now })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "suspended",
      fromStatus: subscription.status,
      toStatus: "suspended",
      actorUserId: manager.userId,
      reason: note,
    });
    return updated;
  });
}

export async function reinstateSubscription(
  db: Database,
  actor: Actor,
  subscriptionId: string,
  reason: string,
): Promise<Subscription> {
  const manager = await requireCommercialManager(db, actor);
  const note = assertReason(reason);

  return withTransaction(db, async (tx) => {
    const subscription = await loadSubscription(tx, subscriptionId);
    if (!canTransitionSubscription(subscription.status, "active")) {
      throw new AppError(`A ${subscription.status} subscription cannot be reinstated.`, {
        code: "CONFLICT",
      });
    }
    const [updated] = await tx
      .update(subscriptions)
      .set({ status: "active", suspendedAt: null, updatedAt: new Date() })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "reinstated",
      fromStatus: subscription.status,
      toStatus: "active",
      actorUserId: manager.userId,
      reason: note,
    });
    return updated;
  });
}

export async function requestCancellation(
  db: Database,
  actor: Actor,
  subscriptionId: string,
  reason: string,
): Promise<Subscription> {
  const note = assertReason(reason, "cancellation reason");
  const subscription = await loadSubscription(db, subscriptionId);
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: subscription.ownerOrganisationId,
    manage: true,
  });
  assertSubscriptionAccess(subject, subscription);

  if (!["active", "trial", "past_due"].includes(subscription.status)) {
    throw new AppError(`A ${subscription.status} subscription cannot be cancelled.`, {
      code: "CONFLICT",
    });
  }
  if (subscription.cancelAtPeriodEnd) return subscription;

  return withTransaction(db, async (tx) => {
    const [updated] = await tx
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: true, updatedAt: new Date() })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "cancel_requested",
      fromStatus: subscription.status,
      toStatus: subscription.status,
      actorUserId: actor.userId,
      reason: note,
      metadata: { effectiveAt: subscription.currentPeriodEnd?.toISOString() ?? null },
    });
    return updated;
  });
}

export async function reverseCancellation(
  db: Database,
  actor: Actor,
  subscriptionId: string,
): Promise<Subscription> {
  const subscription = await loadSubscription(db, subscriptionId);
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: subscription.ownerOrganisationId,
    manage: true,
  });
  assertSubscriptionAccess(subject, subscription);
  if (!subscription.cancelAtPeriodEnd) return subscription;

  return withTransaction(db, async (tx) => {
    const [updated] = await tx
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: false, updatedAt: new Date() })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "cancel_reversed",
      fromStatus: subscription.status,
      toStatus: subscription.status,
      actorUserId: actor.userId,
      reason: "Cancellation withdrawn by the customer.",
    });
    return updated;
  });
}

export interface ExpiryResult {
  readonly expired: number;
  readonly cancelled: number;
  readonly planChangesApplied: number;
}

/**
 * Applies time-based transitions. There is no scheduler in this repository, so
 * this runs only when called; the ledger records that limitation rather than
 * implying renewals happen automatically.
 */
export async function runSubscriptionMaintenance(
  db: Database,
  now: Date = new Date(),
): Promise<ExpiryResult> {
  const due = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        inArray(subscriptions.status, ["active", "trial", "past_due"]),
        or(
          and(
            isNotNull(subscriptions.currentPeriodEnd),
            lte(subscriptions.currentPeriodEnd, now),
          ),
          and(
            eq(subscriptions.status, "trial"),
            isNotNull(subscriptions.trialEndsAt),
            lte(subscriptions.trialEndsAt, now),
          ),
        ),
      ),
    );

  let expired = 0;
  let cancelled = 0;
  let planChangesApplied = 0;

  for (const subscription of due) {
    const next: SubscriptionStatus = subscription.cancelAtPeriodEnd
      ? "cancelled"
      : "expired";
    await withTransaction(db, async (tx) => {
      await tx
        .update(subscriptions)
        .set({
          status: next,
          endedAt: now,
          ...(next === "cancelled" ? { cancelledAt: now } : {}),
          updatedAt: now,
        })
        .where(eq(subscriptions.id, subscription.id));
      await appendEvent(tx, {
        subscriptionId: subscription.id,
        kind: next === "cancelled" ? "cancelled" : "expired",
        fromStatus: subscription.status,
        toStatus: next,
        actorType: "system",
        reason:
          next === "cancelled"
            ? "Cancellation requested by the customer took effect at the end of the period."
            : "The paid period ended and no renewal payment was confirmed.",
      });
    });
    if (next === "cancelled") cancelled += 1;
    else expired += 1;
  }

  const pending = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        isNotNull(subscriptions.pendingPlanVersionId),
        isNotNull(subscriptions.pendingEffectiveAt),
        lte(subscriptions.pendingEffectiveAt, now),
        inArray(subscriptions.status, ["active", "past_due"]),
      ),
    );

  for (const subscription of pending) {
    await applyScheduledPlanChange(db, subscription.id, now);
    planChangesApplied += 1;
  }

  return { expired, cancelled, planChangesApplied };
}

export interface SchedulePlanChangeInput {
  readonly planSlug: string;
  readonly interval: BillingInterval;
  readonly currencyCode: string;
  readonly marketCode?: string;
  readonly reason: string;
}

/**
 * Records a plan change effective at the renewal boundary. No proration is
 * applied and no amount is recalculated, because neither the arithmetic nor the
 * provider handling for a mid-period change has been implemented.
 */
export async function schedulePlanChange(
  db: Database,
  actor: Actor,
  subscriptionId: string,
  input: SchedulePlanChangeInput,
): Promise<Subscription> {
  const reason = assertReason(input.reason, "change reason");
  const subscription = await loadSubscription(db, subscriptionId);
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: subscription.ownerOrganisationId,
    manage: true,
  });
  assertSubscriptionAccess(subject, subscription);

  if (!["active", "trial", "past_due", "pending"].includes(subscription.status)) {
    throw new AppError(`A ${subscription.status} subscription cannot change plan.`, {
      code: "CONFLICT",
    });
  }

  const target = await findPlanBySlug(db, input.planSlug);
  if (!target) throw new AppError("Plan not found.", { code: "NOT_FOUND" });
  if (target.plan.id === subscription.planId) {
    throw new AppError("That is already the current plan.", { code: "CONFLICT" });
  }

  let price: PlanPrice | null = null;
  if (subscription.source === "paid") {
    const offered = await findActivePrice(db, {
      planSlug: input.planSlug,
      interval: input.interval,
      currencyCode: input.currencyCode.toUpperCase(),
      marketCode: input.marketCode ?? "NG",
    });
    if (!offered) {
      throw new AppError("The target plan has no approved price for that interval.", {
        code: "CONFLICT",
      });
    }
    price = offered.price;
  }

  const currentPlan = await db.query.plans.findFirst({
    where: eq(plans.id, subscription.planId),
  });
  const direction =
    currentPlan && target.plan.tierRank > currentPlan.tierRank ? "upgrade" : "downgrade";
  const effectiveAt =
    subscription.source === "paid" && subscription.currentPeriodEnd
      ? subscription.currentPeriodEnd
      : new Date();

  const updated = await withTransaction(db, async (tx) => {
    const [row] = await tx
      .update(subscriptions)
      .set({
        pendingPlanVersionId: target.version.id,
        pendingPriceId: price?.id ?? null,
        pendingInterval: input.interval,
        pendingEffectiveAt: effectiveAt,
        pendingRequestedByUserId: actor.userId,
        pendingReason: reason,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!row)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "plan_changed",
      fromStatus: subscription.status,
      toStatus: subscription.status,
      actorUserId: actor.userId,
      reason,
      metadata: {
        scheduled: true,
        direction,
        toPlanSlug: input.planSlug,
        effectiveAt: effectiveAt.toISOString(),
      },
    });
    return row;
  });

  if (subscription.source !== "paid") {
    return (await applyScheduledPlanChange(db, subscriptionId)) ?? updated;
  }
  return updated;
}

/** Applies a pending plan change once its effective date has arrived. */
export async function applyScheduledPlanChange(
  db: Database,
  subscriptionId: string,
  now: Date = new Date(),
): Promise<Subscription | null> {
  const subscription = await loadSubscription(db, subscriptionId);
  if (!subscription.pendingPlanVersionId || !subscription.pendingEffectiveAt) return null;
  if (subscription.pendingEffectiveAt.getTime() > now.getTime()) return null;

  const targetVersion = await db.query.planVersions.findFirst({
    where: eq(planVersions.id, subscription.pendingPlanVersionId),
  });
  if (!targetVersion)
    throw new AppError("Pending plan version not found.", { code: "NOT_FOUND" });

  return withTransaction(db, async (tx) => {
    const [row] = await tx
      .update(subscriptions)
      .set({
        planId: targetVersion.planId,
        planVersionId: targetVersion.id,
        priceId: subscription.pendingPriceId,
        interval: subscription.pendingInterval ?? subscription.interval,
        pendingPlanVersionId: null,
        pendingPriceId: null,
        pendingInterval: null,
        pendingEffectiveAt: null,
        pendingRequestedByUserId: null,
        pendingReason: null,
        updatedAt: now,
      })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!row)
      throw new AppError("Subscription update returned no row.", { code: "INTERNAL" });
    await appendEvent(tx, {
      subscriptionId,
      kind: "plan_changed",
      fromStatus: subscription.status,
      toStatus: subscription.status,
      actorType: "system",
      reason: subscription.pendingReason,
      metadata: {
        applied: true,
        fromPlanVersionId: subscription.planVersionId,
        toPlanVersionId: targetVersion.id,
        fromPriceId: subscription.priceId,
        toPriceId: subscription.pendingPriceId,
      },
    });
    return row;
  });
}

/** Whether an owner has a live subscription that grants paid features. */
export async function hasLiveSubscription(
  db: Database,
  subject: BillingSubject,
): Promise<boolean> {
  const subscription = await findLive(db, subject);
  return subscription !== null && subscription.status !== "pending";
}

/** Adds the plan identity a client needs, without exposing provider payloads. */
export async function describeSubscription(
  db: Database,
  subscription: Subscription,
): Promise<ReturnType<typeof toSubscriptionView>> {
  const version = await db.query.planVersions.findFirst({
    where: eq(planVersions.id, subscription.planVersionId),
  });
  const plan = version
    ? await db.query.plans.findFirst({ where: eq(plans.id, version.planId) })
    : null;
  const view = toSubscriptionView(
    subscription,
    plan && version ? { slug: plan.slug, name: version.name } : null,
  );
  if (!subscription.pendingPlanVersionId) return view;
  const pendingVersion = await db.query.planVersions.findFirst({
    where: eq(planVersions.id, subscription.pendingPlanVersionId),
  });
  const pendingPlan = pendingVersion
    ? await db.query.plans.findFirst({ where: eq(plans.id, pendingVersion.planId) })
    : null;
  return {
    ...view,
    pendingChange: view.pendingChange
      ? { ...view.pendingChange, planSlug: pendingPlan?.slug ?? null }
      : null,
  };
}
