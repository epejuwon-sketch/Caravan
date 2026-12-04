import { and, asc, eq } from "drizzle-orm";

import type { Database } from "@/modules/database/client";
import {
  planEntitlements,
  planPrices,
  planVersions,
  plans,
  type BillingInterval,
  type PlanEntitlement,
  type PlanPrice,
  type PlanVersion,
} from "@/modules/database/schema";

import { PROPOSED_PLANS } from "./catalogue";

/**
 * Seeds the proposed plan catalogue.
 *
 * Idempotent: a second run adds nothing. It never approves a price and never
 * activates a paid plan, so seeding a real database cannot start a commercial
 * offer by accident.
 */
export interface CommercialSeedCounts {
  readonly plans: number;
  readonly versions: number;
  readonly entitlements: number;
  readonly prices: number;
}

export async function seedCommercialCatalogue(
  db: Database,
): Promise<CommercialSeedCounts> {
  let planCount = 0;
  let versionCount = 0;
  let entitlementCount = 0;
  let priceCount = 0;

  for (const proposed of PROPOSED_PLANS) {
    const existingPlan = await db.query.plans.findFirst({
      where: eq(plans.slug, proposed.slug),
    });
    const plan =
      existingPlan ??
      (
        await db
          .insert(plans)
          .values({
            slug: proposed.slug,
            category: proposed.category,
            status: proposed.planStatus,
            tierRank: proposed.tierRank,
          })
          .returning()
      )[0]!;
    if (!existingPlan) planCount += 1;

    const existingVersion = await db.query.planVersions.findFirst({
      where: and(eq(planVersions.planId, plan.id), eq(planVersions.version, 1)),
    });
    const version =
      existingVersion ??
      (
        await db
          .insert(planVersions)
          .values({
            planId: plan.id,
            version: 1,
            name: proposed.name,
            publicDescription: proposed.publicDescription,
            internalDescription: proposed.internalDescription,
            status: proposed.planStatus,
            seatsIncluded: proposed.seatsIncluded,
            trialDays: proposed.trialDays,
            effectiveFrom: proposed.planStatus === "active" ? new Date() : null,
          })
          .returning()
      )[0]!;
    if (!existingVersion) versionCount += 1;

    const insertedEntitlements = await db
      .insert(planEntitlements)
      .values(
        proposed.entitlements.map((entitlement) => ({
          planVersionId: version.id,
          featureKey: entitlement.key,
          enabled: entitlement.enabled,
          limitValue: entitlement.limit,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: planEntitlements.id });
    entitlementCount += insertedEntitlements.length;

    for (const price of proposed.prices) {
      const existingPrice = await db.query.planPrices.findFirst({
        where: and(
          eq(planPrices.planVersionId, version.id),
          eq(planPrices.currencyCode, price.currencyCode),
          eq(planPrices.interval, price.interval),
          eq(planPrices.marketCode, price.marketCode),
        ),
      });
      if (existingPrice) continue;
      await db.insert(planPrices).values({
        planVersionId: version.id,
        currencyCode: price.currencyCode,
        interval: price.interval,
        amountMinor: price.amountMinor,
        status: "draft",
        marketCode: price.marketCode,
        notes: price.notes,
      });
      priceCount += 1;
    }
  }

  return {
    plans: planCount,
    versions: versionCount,
    entitlements: entitlementCount,
    prices: priceCount,
  };
}

export interface PlanWithCommercialDetail {
  readonly plan: {
    readonly id: string;
    readonly slug: string;
    readonly category: string;
    readonly status: string;
    readonly tierRank: number;
  };
  readonly version: PlanVersion;
  readonly entitlements: readonly PlanEntitlement[];
  readonly prices: readonly PlanPrice[];
}

/** The latest version of every plan, ordered from Free upwards. */
export async function listPlanCatalogue(
  db: Database,
): Promise<PlanWithCommercialDetail[]> {
  const rows = await db
    .select({ plan: plans, version: planVersions })
    .from(plans)
    .innerJoin(planVersions, eq(planVersions.planId, plans.id))
    .orderBy(asc(plans.tierRank), asc(planVersions.version));

  const latest = new Map<
    string,
    { plan: (typeof rows)[number]["plan"]; version: PlanVersion }
  >();
  for (const row of rows) {
    latest.set(row.plan.id, row);
  }

  const result: PlanWithCommercialDetail[] = [];
  for (const { plan, version } of latest.values()) {
    const [entitlements, prices] = await Promise.all([
      db
        .select()
        .from(planEntitlements)
        .where(eq(planEntitlements.planVersionId, version.id))
        .orderBy(asc(planEntitlements.featureKey)),
      db
        .select()
        .from(planPrices)
        .where(eq(planPrices.planVersionId, version.id))
        .orderBy(asc(planPrices.currencyCode), asc(planPrices.interval)),
    ]);
    result.push({ plan, version, entitlements, prices });
  }
  return result.sort((a, b) => a.plan.tierRank - b.plan.tierRank);
}

export async function findPlanBySlug(
  db: Database,
  slug: string,
): Promise<PlanWithCommercialDetail | null> {
  const catalogue = await listPlanCatalogue(db);
  return catalogue.find((entry) => entry.plan.slug === slug) ?? null;
}

/** The Free plan is the baseline when no paid subscription is live. */
export async function findFreePlan(
  db: Database,
): Promise<PlanWithCommercialDetail | null> {
  return findPlanBySlug(db, "free");
}

export interface ActivePriceLookup {
  readonly planSlug: string;
  readonly interval: BillingInterval;
  readonly currencyCode: string;
  readonly marketCode: string;
}

/**
 * Returns the price a customer would actually be charged. Only an `active`
 * price qualifies; a draft, pending or approved price is not an offer.
 */
export async function findActivePrice(
  db: Database,
  lookup: ActivePriceLookup,
): Promise<{ plan: PlanWithCommercialDetail; price: PlanPrice } | null> {
  const plan = await findPlanBySlug(db, lookup.planSlug);
  if (!plan) return null;
  const price = plan.prices.find(
    (row) =>
      row.status === "active" &&
      row.interval === lookup.interval &&
      row.currencyCode === lookup.currencyCode &&
      row.marketCode === lookup.marketCode,
  );
  return price ? { plan, price } : null;
}
