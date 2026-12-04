import type { Invoice, PlanPrice, Subscription } from "@/modules/database/schema";

import { entitlementDefinition } from "./entitlements/catalog";
import type { PlanWithCommercialDetail } from "./plans/service";

/**
 * Response shapes.
 *
 * Internal identifiers, approval user ids, provider payloads and internal notes
 * stay server-side. A public plan response says what a plan includes and whether
 * a price is an offer, and nothing about who approved it or what was discussed.
 */

export interface PublicPrice {
  readonly currencyCode: string;
  readonly interval: string;
  readonly amountMinor: number;
  readonly marketCode: string;
  readonly status: string;
  readonly isContract: boolean;
  readonly effectiveFrom: string | null;
  readonly isOffer: boolean;
}

export interface PublicPlan {
  readonly slug: string;
  readonly name: string;
  readonly category: string;
  readonly status: string;
  readonly version: number;
  readonly description: string;
  readonly seatsIncluded: number;
  readonly trialDays: number | null;
  readonly pricingStatus: "offered" | "proposed" | "none";
  readonly prices: readonly PublicPrice[];
  readonly entitlements: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly description: string;
    readonly kind: string;
    readonly unit: string | null;
    readonly included: boolean;
    readonly limit: number | null;
  }>;
}

export function toPublicPlan(entry: PlanWithCommercialDetail): PublicPlan {
  const activePrices = entry.prices.filter((price) => price.status === "active");
  const pricingStatus =
    activePrices.length > 0 ? "offered" : entry.prices.length > 0 ? "proposed" : "none";

  return {
    slug: entry.plan.slug,
    name: entry.version.name,
    category: entry.plan.category,
    status: entry.plan.status,
    version: entry.version.version,
    description: entry.version.publicDescription,
    seatsIncluded: entry.version.seatsIncluded,
    trialDays: entry.version.trialDays,
    pricingStatus,
    prices: entry.prices.map((price) => toPublicPrice(price)),
    entitlements: entry.entitlements
      .map((row) => {
        const definition = entitlementDefinition(row.featureKey);
        if (!definition || definition.capability !== "available") return null;
        return {
          key: definition.key,
          label: definition.label,
          description: definition.description,
          kind: definition.kind,
          unit: definition.unit,
          included: row.enabled,
          limit: row.limitValue,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null),
  };
}

function toPublicPrice(price: PlanPrice): PublicPrice {
  return {
    currencyCode: price.currencyCode,
    interval: price.interval,
    amountMinor: price.amountMinor,
    marketCode: price.marketCode,
    status: price.status,
    isContract: price.isContract,
    effectiveFrom: price.effectiveFrom?.toISOString() ?? null,
    isOffer: price.status === "active",
  };
}

export interface SubscriptionView {
  readonly id: string;
  readonly status: string;
  readonly source: string;
  readonly planSlug: string | null;
  readonly planName: string | null;
  readonly interval: string;
  readonly currencyCode: string;
  readonly startedAt: string | null;
  readonly currentPeriodStart: string | null;
  readonly currentPeriodEnd: string | null;
  readonly trialEndsAt: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly pendingChange: {
    readonly planSlug: string | null;
    readonly effectiveAt: string | null;
    readonly reason: string | null;
  } | null;
}

export function toSubscriptionView(
  subscription: Subscription,
  plan: { slug: string; name: string } | null,
): SubscriptionView {
  return {
    id: subscription.id,
    status: subscription.status,
    source: subscription.source,
    planSlug: plan?.slug ?? null,
    planName: plan?.name ?? null,
    interval: subscription.interval,
    currencyCode: subscription.currencyCode,
    startedAt: subscription.startedAt?.toISOString() ?? null,
    currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
    trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    pendingChange: subscription.pendingEffectiveAt
      ? {
          planSlug: null,
          effectiveAt: subscription.pendingEffectiveAt.toISOString(),
          reason: subscription.pendingReason,
        }
      : null,
  };
}

export interface InvoiceView {
  readonly id: string;
  readonly reference: string;
  readonly status: string;
  readonly currencyCode: string;
  readonly subtotalMinor: number;
  readonly taxMinor: number;
  readonly totalMinor: number;
  readonly amountPaidMinor: number;
  readonly isTaxInvoice: boolean;
  readonly issuedAt: string | null;
  readonly dueAt: string | null;
  readonly paidAt: string | null;
}

export function toInvoiceView(invoice: Invoice): InvoiceView {
  return {
    id: invoice.id,
    reference: invoice.reference,
    status: invoice.status,
    currencyCode: invoice.currencyCode,
    subtotalMinor: invoice.subtotalMinor,
    taxMinor: invoice.taxMinor,
    totalMinor: invoice.totalMinor,
    amountPaidMinor: invoice.amountPaidMinor,
    isTaxInvoice: invoice.isTaxInvoice,
    issuedAt: invoice.issuedAt?.toISOString() ?? null,
    dueAt: invoice.dueAt?.toISOString() ?? null,
    paidAt: invoice.paidAt?.toISOString() ?? null,
  };
}
