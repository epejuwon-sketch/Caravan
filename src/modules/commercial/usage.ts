import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  usageEvents,
  type UsageEvent,
  type UsageFeatureKey,
} from "@/modules/database/schema";

import { resolveBillingSubject, type BillingSubject } from "./access";
import { entitlementDefinition } from "./entitlements/catalog";
import { planContextFor, resolveEntitlements } from "./entitlements/service";

/**
 * Usage accounting.
 *
 * Only metered features produce events. Applications and readiness assessments
 * are counted from the records themselves, so recording an event for them would
 * double-count and is refused. An event carries an idempotency key: a retried
 * request returns the original row instead of adding a second unit.
 */

export interface RecordUsageInput {
  readonly feature: UsageFeatureKey;
  readonly quantity?: number;
  readonly resourceType?: string | null;
  readonly resourceId?: string | null;
  readonly idempotencyKey: string;
  readonly organisationId?: string | null | undefined;
  readonly occurredAt?: Date;
}

export interface RecordUsageResult {
  readonly event: UsageEvent;
  readonly duplicate: boolean;
}

const RECORD_DERIVED_FEATURES: readonly UsageFeatureKey[] = [
  "application",
  "readiness_assessment",
  "organisation_seat",
];

export async function recordUsageEvent(
  db: Database,
  actor: Actor,
  input: RecordUsageInput,
): Promise<RecordUsageResult> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: input.organisationId,
    manage: Boolean(input.organisationId),
  });
  return recordUsageForSubject(db, subject, actor.userId, input);
}

/** Internal entry point: the caller has already resolved and authorised the subject. */
export async function recordUsageForSubject(
  db: Database,
  subject: BillingSubject,
  actorUserId: string | null,
  input: RecordUsageInput,
): Promise<RecordUsageResult> {
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new AppError("Usage quantity must be a positive whole number.", {
      code: "BAD_REQUEST",
    });
  }
  if (RECORD_DERIVED_FEATURES.includes(input.feature)) {
    throw new AppError(
      "This feature is counted from its records, not from usage events.",
      { code: "BAD_REQUEST", details: { feature: input.feature } },
    );
  }
  const key = input.idempotencyKey.trim();
  if (key.length < 8 || key.length > 200) {
    throw new AppError("An idempotency key of 8 to 200 characters is required.", {
      code: "BAD_REQUEST",
      details: { field: "idempotencyKey" },
    });
  }

  const context = await planContextFor(db, subject);
  const [inserted] = await db
    .insert(usageEvents)
    .values({
      ownerUserId: subject.userId,
      ownerOrganisationId: subject.organisationId,
      actorUserId,
      feature: input.feature,
      quantity,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      idempotencyKey: key,
      subscriptionId: context.subscriptionId,
      planVersionId: context.planVersionId,
      occurredAt: input.occurredAt ?? new Date(),
    })
    .onConflictDoNothing({ target: usageEvents.idempotencyKey })
    .returning();

  if (inserted) return { event: inserted, duplicate: false };

  const existing = await db.query.usageEvents.findFirst({
    where: eq(usageEvents.idempotencyKey, key),
  });
  if (!existing) {
    throw new AppError("Usage event could not be recorded.", { code: "INTERNAL" });
  }
  return { event: existing, duplicate: true };
}

export async function listUsageEvents(
  db: Database,
  actor: Actor,
  options: {
    readonly organisationId?: string | null | undefined;
    readonly limit?: number;
  } = {},
): Promise<readonly UsageEvent[]> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: options.organisationId,
  });
  return listUsageForSubject(db, subject, options.limit);
}

export async function listUsageForSubject(
  db: Database,
  subject: BillingSubject,
  limit = 50,
): Promise<readonly UsageEvent[]> {
  const ownerCondition =
    subject.kind === "user"
      ? eq(usageEvents.ownerUserId, subject.userId!)
      : eq(usageEvents.ownerOrganisationId, subject.organisationId!);
  return db
    .select()
    .from(usageEvents)
    .where(ownerCondition)
    .orderBy(desc(usageEvents.occurredAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export interface UsageSummaryRow {
  readonly feature: string;
  readonly label: string;
  readonly capability: string;
  readonly unit: string | null;
  readonly included: number | null;
  readonly consumed: number;
  readonly remaining: number | null;
  readonly overage: number;
  readonly unmetered: boolean;
}

/**
 * A usage summary derived from the entitlement evaluation, so a screen and an
 * enforcement check cannot disagree about what was consumed.
 */
export async function usageSummary(
  db: Database,
  actor: Actor,
  options: { readonly organisationId?: string | null | undefined } = {},
): Promise<{ readonly rows: readonly UsageSummaryRow[]; readonly access: string }> {
  const subject = await resolveBillingSubject(db, actor, {
    organisationId: options.organisationId,
  });
  const resolved = await resolveEntitlements(db, subject);

  const rows = resolved.snapshot.decisions
    .filter((decision) => entitlementDefinition(decision.key)?.usageFeature)
    .map((decision) => ({
      feature: decision.key,
      label: decision.label,
      capability: decision.capability,
      unit: decision.unit,
      included: decision.limit,
      consumed: decision.used,
      remaining: decision.remaining,
      overage: decision.limit === null ? 0 : Math.max(0, decision.used - decision.limit),
      unmetered: decision.kind === "boolean",
    }));

  return { rows, access: resolved.snapshot.access };
}

/** Sum of quantities recorded for one feature, used by metered limit checks. */
export async function sumUsage(
  db: Database,
  subject: BillingSubject,
  feature: UsageFeatureKey,
): Promise<number> {
  const ownerCondition =
    subject.kind === "user"
      ? eq(usageEvents.ownerUserId, subject.userId!)
      : eq(usageEvents.ownerOrganisationId, subject.organisationId!);
  const rows = await db
    .select({ quantity: usageEvents.quantity })
    .from(usageEvents)
    .where(and(ownerCondition, eq(usageEvents.feature, feature)));
  return rows.reduce((total, row) => total + row.quantity, 0);
}
