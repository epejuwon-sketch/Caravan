import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { withTransaction } from "@/modules/database/transactions";
import {
  planPrices,
  planVersions,
  type BillingInterval,
  type PlanPrice,
  type PriceStatus,
} from "@/modules/database/schema";

import { requireCommercialManager } from "./access";
import { assertMinor } from "./money";

/**
 * Price approval lifecycle.
 *
 *   draft → pending_approval → approved → active → retired
 *                    ↓
 *                  draft (rejected, with a reason)
 *
 * Rules that are enforced here rather than described in a policy document:
 * - a price cannot be offered until it is `active`;
 * - only an `approved` price can be activated;
 * - the person who submitted a price cannot approve it, so approval is real
 *   separation of duties rather than a second click by the same person;
 * - activating a price retires the previous active price in the same slot
 *   instead of overwriting it, so an existing subscription keeps its history.
 */

const MIN_REASON_LENGTH = 10;

export interface CreatePriceInput {
  readonly planVersionId: string;
  readonly currencyCode: string;
  readonly interval: BillingInterval;
  readonly amountMinor: number;
  readonly marketCode?: string;
  readonly isContract?: boolean;
  readonly notes?: string;
  readonly effectiveFrom?: Date | null;
}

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

export async function createPriceDraft(
  db: Database,
  actor: Actor,
  input: CreatePriceInput,
): Promise<PlanPrice> {
  const manager = await requireCommercialManager(db, actor);
  assertMinor(input.amountMinor, "price");

  const version = await db.query.planVersions.findFirst({
    where: eq(planVersions.id, input.planVersionId),
  });
  if (!version) {
    throw new AppError("Plan version not found.", { code: "NOT_FOUND" });
  }

  const [price] = await db
    .insert(planPrices)
    .values({
      planVersionId: input.planVersionId,
      currencyCode: input.currencyCode.toUpperCase(),
      interval: input.interval,
      amountMinor: input.amountMinor,
      status: "draft",
      marketCode: input.marketCode ?? "NG",
      isContract: input.isContract ?? false,
      notes: input.notes ?? null,
      effectiveFrom: input.effectiveFrom ?? null,
      createdByUserId: manager.userId,
    })
    .returning();

  if (!price) throw new AppError("Price insert returned no row.", { code: "INTERNAL" });
  await recordAuditEvent(db, {
    eventType: "commercial.price.created",
    entityType: "plan_price",
    entityId: price.id,
    actorType: "user",
    actorUserId: manager.userId,
    metadata: {
      planVersionId: input.planVersionId,
      currencyCode: price.currencyCode,
      interval: price.interval,
      amountMinor: price.amountMinor,
      status: "draft",
    },
  });
  return price;
}

async function loadPrice(db: Database, priceId: string): Promise<PlanPrice> {
  const price = await db.query.planPrices.findFirst({
    where: eq(planPrices.id, priceId),
  });
  if (!price) throw new AppError("Price not found.", { code: "NOT_FOUND" });
  return price;
}

function assertStatus(
  price: PlanPrice,
  allowed: readonly PriceStatus[],
  action: string,
): void {
  if (!allowed.includes(price.status)) {
    throw new AppError(`Cannot ${action} a price that is ${price.status}.`, {
      code: "CONFLICT",
      details: { status: price.status, allowed },
    });
  }
}

export async function submitPriceForApproval(
  db: Database,
  actor: Actor,
  priceId: string,
  note?: string,
): Promise<PlanPrice> {
  const manager = await requireCommercialManager(db, actor);
  return withTransaction(db, async (tx) => {
    const price = await loadPrice(tx, priceId);
    assertStatus(price, ["draft"], "submit");

    const [updated] = await tx
      .update(planPrices)
      .set({
        status: "pending_approval",
        submittedByUserId: manager.userId,
        submittedAt: new Date(),
        approvalNote: note?.trim() ? note.trim() : null,
        updatedAt: new Date(),
      })
      .where(eq(planPrices.id, priceId))
      .returning();
    if (!updated)
      throw new AppError("Price update returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "commercial.price.submitted",
      entityType: "plan_price",
      entityId: priceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: {
        fromStatus: price.status,
        toStatus: updated.status,
        note: note ?? null,
      },
    });
    return updated;
  });
}

export async function approvePrice(
  db: Database,
  actor: Actor,
  priceId: string,
  note: string,
): Promise<PlanPrice> {
  const manager = await requireCommercialManager(db, actor);
  const reason = assertReason(note, "approval note");

  return withTransaction(db, async (tx) => {
    const price = await loadPrice(tx, priceId);
    assertStatus(price, ["pending_approval"], "approve");
    if (price.submittedByUserId === manager.userId) {
      throw new AppError(
        "A price must be approved by someone other than the person who submitted it.",
        {
          code: "FORBIDDEN",
          details: { rule: "separation_of_duties" },
        },
      );
    }

    const [updated] = await tx
      .update(planPrices)
      .set({
        status: "approved",
        approvedByUserId: manager.userId,
        approvedAt: new Date(),
        approvalNote: reason,
        updatedAt: new Date(),
      })
      .where(eq(planPrices.id, priceId))
      .returning();
    if (!updated)
      throw new AppError("Price update returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "commercial.price.approved",
      entityType: "plan_price",
      entityId: priceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: {
        fromStatus: price.status,
        toStatus: updated.status,
        note: reason,
        submittedByUserId: price.submittedByUserId,
        independentApproval: price.submittedByUserId !== manager.userId,
      },
    });
    return updated;
  });
}

export async function rejectPrice(
  db: Database,
  actor: Actor,
  priceId: string,
  note: string,
): Promise<PlanPrice> {
  const manager = await requireCommercialManager(db, actor);
  const reason = assertReason(note, "rejection note");

  return withTransaction(db, async (tx) => {
    const price = await loadPrice(tx, priceId);
    assertStatus(price, ["pending_approval"], "reject");

    const [updated] = await tx
      .update(planPrices)
      .set({
        status: "draft",
        submittedByUserId: null,
        submittedAt: null,
        approvalNote: reason,
        updatedAt: new Date(),
      })
      .where(eq(planPrices.id, priceId))
      .returning();
    if (!updated)
      throw new AppError("Price update returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "commercial.price.rejected",
      entityType: "plan_price",
      entityId: priceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: { fromStatus: price.status, toStatus: updated.status, note: reason },
    });
    return updated;
  });
}

/**
 * Activates an approved price. Any other active price for the same plan
 * version, currency, interval and market is retired in the same transaction,
 * so the slot never has two live prices and history is preserved.
 */
export async function activatePrice(
  db: Database,
  actor: Actor,
  priceId: string,
): Promise<PlanPrice> {
  const manager = await requireCommercialManager(db, actor);

  return withTransaction(db, async (tx) => {
    const price = await loadPrice(tx, priceId);
    assertStatus(price, ["approved"], "activate");

    const conflicting = await tx
      .select()
      .from(planPrices)
      .where(
        and(
          eq(planPrices.planVersionId, price.planVersionId),
          eq(planPrices.currencyCode, price.currencyCode),
          eq(planPrices.interval, price.interval),
          eq(planPrices.marketCode, price.marketCode),
          eq(planPrices.status, "active"),
        ),
      );

    for (const previous of conflicting) {
      if (previous.id === price.id) continue;
      await tx
        .update(planPrices)
        .set({ status: "retired", updatedAt: new Date() })
        .where(eq(planPrices.id, previous.id));
      await recordAuditEvent(tx, {
        eventType: "commercial.price.retired",
        entityType: "plan_price",
        entityId: previous.id,
        actorType: "user",
        actorUserId: manager.userId,
        metadata: { reason: "superseded", supersededBy: price.id },
      });
    }

    const [updated] = await tx
      .update(planPrices)
      .set({
        status: "active",
        effectiveFrom: price.effectiveFrom ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(planPrices.id, priceId))
      .returning();
    if (!updated)
      throw new AppError("Price update returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "commercial.price.activated",
      entityType: "plan_price",
      entityId: priceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: {
        fromStatus: price.status,
        toStatus: updated.status,
        amountMinor: updated.amountMinor,
        currencyCode: updated.currencyCode,
        interval: updated.interval,
        marketCode: updated.marketCode,
      },
    });
    return updated;
  });
}

export async function retirePrice(
  db: Database,
  actor: Actor,
  priceId: string,
  reason: string,
): Promise<PlanPrice> {
  const manager = await requireCommercialManager(db, actor);
  const note = assertReason(reason);

  return withTransaction(db, async (tx) => {
    const price = await loadPrice(tx, priceId);
    assertStatus(price, ["active", "approved"], "retire");

    const [updated] = await tx
      .update(planPrices)
      .set({ status: "retired", updatedAt: new Date() })
      .where(eq(planPrices.id, priceId))
      .returning();
    if (!updated)
      throw new AppError("Price update returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "commercial.price.retired",
      entityType: "plan_price",
      entityId: priceId,
      actorType: "user",
      actorUserId: manager.userId,
      metadata: { fromStatus: price.status, toStatus: updated.status, reason: note },
    });
    return updated;
  });
}

export async function listPricesPendingApproval(db: Database): Promise<PlanPrice[]> {
  return db
    .select()
    .from(planPrices)
    .where(eq(planPrices.status, "pending_approval"))
    .orderBy(desc(planPrices.submittedAt));
}
