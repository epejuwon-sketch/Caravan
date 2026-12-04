import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { currencies } from "./geography";
import {
  billingInterval,
  invoiceLineKind,
  invoiceStatus,
  paymentEventStatus,
  paymentProvider,
  planCategory,
  planStatus,
  priceStatus,
  subscriptionEventKind,
  subscriptionSource,
  subscriptionStatus,
  usageFeature,
} from "./enums";
import { organisations } from "./organisations";
import { users } from "./users";

/**
 * Commercial records: plans, versioned plan shapes, prices with an approval
 * lifecycle, subscriptions, usage events, invoices and provider payment events.
 *
 * Three separations matter here and are enforced in the schema rather than left
 * to convention:
 *
 * 1. A plan identity (`plans`) is stable; its shape (`plan_versions`) is
 *    immutable, so changing a limit creates a new version instead of rewriting
 *    what an existing subscription agreed to.
 * 2. A price is not usable because someone typed it. `price_status` moves
 *    draft → pending_approval → approved → active → retired, and only an
 *    `active` price can be offered.
 * 3. An invoice is a request for payment, never proof of one. `payment_events`
 *    records what a provider actually signed, and only that can mark an invoice
 *    paid or activate a paid subscription.
 *
 * Amounts are integer minor units with an explicit currency on every row.
 */

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 60 }).notNull(),
    category: planCategory("category").notNull(),
    status: planStatus("status").notNull().default("draft"),
    /** Lower rank is a smaller plan; used for upgrade/downgrade direction. */
    tierRank: integer("tier_rank").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("plans_slug_unique_idx").on(table.slug),
    check("plans_slug_format", sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*$'`),
    check("plans_tier_rank_positive", sql`${table.tierRank} >= 0`),
  ],
);

export const planVersions = pgTable(
  "plan_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict", onUpdate: "cascade" }),
    version: integer("version").notNull(),
    name: varchar("name", { length: 80 }).notNull(),
    publicDescription: text("public_description").notNull(),
    internalDescription: text("internal_description").notNull(),
    status: planStatus("status").notNull().default("draft"),
    /** Seats included before any add-on is purchased. */
    seatsIncluded: integer("seats_included").notNull().default(1),
    /** Null means no trial is offered; a number is a proposal, not a promise. */
    trialDays: integer("trial_days"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("plan_versions_plan_version_unique_idx").on(table.planId, table.version),
    check("plan_versions_version_positive", sql`${table.version} >= 1`),
    check("plan_versions_seats_positive", sql`${table.seatsIncluded} >= 1`),
    check(
      "plan_versions_trial_days_valid",
      sql`${table.trialDays} is null or ${table.trialDays} between 1 and 90`,
    ),
  ],
);

/**
 * Entitlements are rows, not a JSON blob, so a limit can be queried and a
 * missing feature is a missing row rather than an undefined property.
 * `limit_value = null` means unlimited; `enabled = false` means not included.
 */
export const planEntitlements = pgTable(
  "plan_entitlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planVersionId: uuid("plan_version_id")
      .notNull()
      .references(() => planVersions.id, { onDelete: "cascade", onUpdate: "cascade" }),
    featureKey: varchar("feature_key", { length: 64 }).notNull(),
    enabled: boolean("enabled").notNull().default(false),
    limitValue: integer("limit_value"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("plan_entitlements_version_feature_unique_idx").on(
      table.planVersionId,
      table.featureKey,
    ),
    check(
      "plan_entitlements_limit_non_negative",
      sql`${table.limitValue} is null or ${table.limitValue} >= 0`,
    ),
    check(
      "plan_entitlements_disabled_has_no_limit",
      sql`${table.enabled} or ${table.limitValue} is null`,
    ),
  ],
);

export const planPrices = pgTable(
  "plan_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planVersionId: uuid("plan_version_id")
      .notNull()
      .references(() => planVersions.id, { onDelete: "restrict", onUpdate: "cascade" }),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    interval: billingInterval("interval").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    status: priceStatus("status").notNull().default("draft"),
    /** Market the price applies to, e.g. NG, GB, or INT for a global list. */
    marketCode: varchar("market_code", { length: 16 }).notNull().default("NG"),
    /** Contract prices are negotiated and never shown on the public page. */
    isContract: boolean("is_contract").notNull().default(false),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }),
    notes: text("notes"),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalNote: text("approval_note"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("plan_prices_version_idx").on(
      table.planVersionId,
      table.interval,
      table.marketCode,
    ),
    uniqueIndex("plan_prices_one_active_idx")
      .on(table.planVersionId, table.currencyCode, table.interval, table.marketCode)
      .where(sql`${table.status} = 'active'`),
    check("plan_prices_amount_non_negative", sql`${table.amountMinor} >= 0`),
    check(
      "plan_prices_currency_upper",
      sql`${table.currencyCode} = upper(${table.currencyCode})`,
    ),
    check(
      "plan_prices_approval_consistent",
      sql`(${table.status} in ('approved', 'active') and ${table.approvedByUserId} is not null and ${table.approvedAt} is not null)
          or (${table.status} = 'retired')
          or (${table.status} not in ('approved', 'active', 'retired') and ${table.approvedAt} is null)`,
    ),
  ],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    ownerOrganisationId: uuid("owner_organisation_id").references(
      () => organisations.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict", onUpdate: "cascade" }),
    planVersionId: uuid("plan_version_id")
      .notNull()
      .references(() => planVersions.id, { onDelete: "restrict", onUpdate: "cascade" }),
    priceId: uuid("price_id").references(() => planPrices.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    status: subscriptionStatus("status").notNull().default("pending"),
    source: subscriptionSource("source").notNull().default("paid"),
    interval: billingInterval("interval").notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    provider: paymentProvider("provider"),
    providerReference: varchar("provider_reference", { length: 120 }),
    /** A plan change agreed now but effective at the renewal boundary. */
    pendingPlanVersionId: uuid("pending_plan_version_id").references(
      () => planVersions.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    pendingPriceId: uuid("pending_price_id").references(() => planPrices.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    pendingInterval: billingInterval("pending_interval"),
    pendingEffectiveAt: timestamp("pending_effective_at", { withTimezone: true }),
    pendingRequestedByUserId: uuid("pending_requested_by_user_id").references(
      () => users.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    pendingReason: text("pending_reason"),
    grantedByUserId: uuid("granted_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    grantReason: text("grant_reason"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "subscriptions_exactly_one_owner",
      sql`(${table.ownerUserId} is null) <> (${table.ownerOrganisationId} is null)`,
    ),
    check(
      "subscriptions_complimentary_has_reason",
      sql`${table.source} <> 'complimentary' or (${table.grantedByUserId} is not null and ${table.grantReason} is not null)`,
    ),
    check(
      "subscriptions_paid_has_provider_reference",
      sql`${table.status} <> 'active' or ${table.source} <> 'paid' or ${table.providerReference} is not null`,
    ),
    check(
      "subscriptions_cancelled_has_timestamp",
      sql`${table.status} <> 'cancelled' or ${table.cancelledAt} is not null`,
    ),
    uniqueIndex("subscriptions_one_live_per_user_idx")
      .on(table.ownerUserId)
      .where(
        sql`${table.ownerUserId} is not null and ${table.status} not in ('cancelled', 'expired')`,
      ),
    uniqueIndex("subscriptions_one_live_per_organisation_idx")
      .on(table.ownerOrganisationId)
      .where(
        sql`${table.ownerOrganisationId} is not null and ${table.status} not in ('cancelled', 'expired')`,
      ),
  ],
);

/** Append-only history. Every transition names its actor and its reason. */
export const subscriptionEvents = pgTable(
  "subscription_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: subscriptionEventKind("kind").notNull(),
    fromStatus: subscriptionStatus("from_status"),
    toStatus: subscriptionStatus("to_status"),
    actorType: varchar("actor_type", { length: 20 }).notNull().default("user"),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reason: text("reason"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("subscription_events_subscription_idx").on(
      table.subscriptionId,
      table.createdAt,
    ),
    check(
      "subscription_events_actor_type_valid",
      sql`${table.actorType} in ('user', 'system')`,
    ),
  ],
);

/**
 * Usage is an event log, not a mutable counter. Counts are derived, and an
 * `idempotency_key` makes a retried request harmless.
 */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    ownerOrganisationId: uuid("owner_organisation_id").references(
      () => organisations.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    feature: usageFeature("feature").notNull(),
    quantity: integer("quantity").notNull().default(1),
    resourceType: varchar("resource_type", { length: 60 }),
    resourceId: uuid("resource_id"),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    planVersionId: uuid("plan_version_id").references(() => planVersions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("usage_events_idempotency_unique_idx").on(table.idempotencyKey),
    index("usage_events_owner_feature_idx").on(
      table.ownerUserId,
      table.ownerOrganisationId,
      table.feature,
    ),
    check(
      "usage_events_exactly_one_owner",
      sql`(${table.ownerUserId} is null) <> (${table.ownerOrganisationId} is null)`,
    ),
    check("usage_events_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Internal reference. Never presented as a compliant tax invoice. */
    reference: varchar("reference", { length: 40 }).notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    ownerOrganisationId: uuid("owner_organisation_id").references(
      () => organisations.id,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    planVersionId: uuid("plan_version_id").references(() => planVersions.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    priceId: uuid("price_id").references(() => planPrices.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    subtotalMinor: bigint("subtotal_minor", { mode: "number" }).notNull().default(0),
    taxMinor: bigint("tax_minor", { mode: "number" }).notNull().default(0),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull().default(0),
    /** Sum of verified payments applied to this invoice. Never exceeds the total. */
    amountPaidMinor: bigint("amount_paid_minor", { mode: "number" }).notNull().default(0),
    status: invoiceStatus("status").notNull().default("draft"),
    isTaxInvoice: boolean("is_tax_invoice").notNull().default(false),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    provider: paymentProvider("provider"),
    providerReference: varchar("provider_reference", { length: 120 }),
    notes: text("notes"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("invoices_reference_unique_idx").on(table.reference),
    check(
      "invoices_exactly_one_owner",
      sql`(${table.ownerUserId} is null) <> (${table.ownerOrganisationId} is null)`,
    ),
    check(
      "invoices_total_matches_parts",
      sql`${table.totalMinor} = ${table.subtotalMinor} + ${table.taxMinor}`,
    ),
    check(
      "invoices_amounts_non_negative",
      sql`${table.subtotalMinor} >= 0 and ${table.taxMinor} >= 0 and ${table.totalMinor} >= 0`,
    ),
    check(
      "invoices_paid_has_timestamp",
      sql`${table.status} <> 'paid' or ${table.paidAt} is not null`,
    ),
    check("invoices_never_claims_tax_invoice", sql`${table.isTaxInvoice} = false`),
    check(
      "invoices_paid_not_above_total",
      sql`${table.amountPaidMinor} >= 0 and ${table.amountPaidMinor} <= ${table.totalMinor}`,
    ),
    check(
      "invoices_paid_status_fully_settled",
      sql`${table.status} <> 'paid' or ${table.amountPaidMinor} = ${table.totalMinor}`,
    ),
  ],
);

export const invoiceLineItems = pgTable(
  "invoice_line_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade", onUpdate: "cascade" }),
    position: integer("position").notNull().default(0),
    kind: invoiceLineKind("kind").notNull().default("plan"),
    description: varchar("description", { length: 200 }).notNull(),
    quantity: numeric("quantity", { precision: 10, scale: 3 }).notNull().default("1"),
    unitAmountMinor: bigint("unit_amount_minor", { mode: "number" }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("invoice_line_items_invoice_idx").on(table.invoiceId, table.position),
    check(
      "invoice_line_items_amount_non_negative",
      sql`${table.unitAmountMinor} >= 0 and ${table.amountMinor} >= 0`,
    ),
  ],
);

/**
 * What a provider actually sent. The unique `(provider, provider_event_id)`
 * pair is the replay guard: a webhook delivered twice cannot be processed twice.
 */
export const paymentEvents = pgTable(
  "payment_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: paymentProvider("provider").notNull(),
    providerEventId: varchar("provider_event_id", { length: 200 }).notNull(),
    eventType: varchar("event_type", { length: 120 }).notNull(),
    status: paymentEventStatus("status").notNull().default("received"),
    signatureValid: boolean("signature_valid").notNull().default(false),
    payloadSha256: char("payload_sha256", { length: 64 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }),
    currencyCode: char("currency_code", { length: 3 }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    invoiceId: uuid("invoice_id").references(() => invoices.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    error: varchar("error", { length: 500 }),
  },
  (table) => [
    uniqueIndex("payment_events_provider_event_unique_idx").on(
      table.provider,
      table.providerEventId,
    ),
    check(
      "payment_events_currency_upper",
      sql`${table.currencyCode} is null or ${table.currencyCode} = upper(${table.currencyCode})`,
    ),
    check(
      "payment_events_amount_non_negative",
      sql`${table.amountMinor} is null or ${table.amountMinor} >= 0`,
    ),
  ],
);

export type Plan = typeof plans.$inferSelect;
export type PlanVersion = typeof planVersions.$inferSelect;
export type PlanEntitlement = typeof planEntitlements.$inferSelect;
export type PlanPrice = typeof planPrices.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type SubscriptionEvent = typeof subscriptionEvents.$inferSelect;
export type UsageEvent = typeof usageEvents.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type InvoiceLineItem = typeof invoiceLineItems.$inferSelect;
export type PaymentEvent = typeof paymentEvents.$inferSelect;
