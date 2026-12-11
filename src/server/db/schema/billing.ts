import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import { currencies, subscriptionPlans } from './reference';
import {
  actorType,
  billingInterval,
  billingScope,
  invoiceStatus,
  paymentAttemptStatus,
  paymentTransactionStatus,
  refundStatus,
  salesEnquiryEventKind,
  salesEnquiryStatus,
  subscriptionStatus,
  usageMetric,
  usageSubject,
  webhookEventStatus,
} from './enums';

/**
 * A purchased subscription — the only thing that grants paid entitlements.
 *
 * The plan row describes what a plan *offers*; this row records that somebody
 * *bought* it. Scope is either one user or one organisation, never both, and a
 * partial unique index keeps at most one live subscription per owner.
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    scope: billingScope('scope').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'cascade',
    }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: 'restrict' }),
    status: subscriptionStatus('status').notNull().default('pending'),
    interval: billingInterval('interval').notNull(),
    currencyCode: char('currency_code', { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: 'restrict' }),
    /** Price agreed at purchase time, in minor units. Never recalculated from the plan. */
    priceMinor: bigint('price_minor', { mode: 'number' }).notNull(),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    /** Cancellation keeps access until `currentPeriodEnd`. */
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    /** Set when dunning starts; access ends at this instant unless payment arrives. */
    graceEndsAt: timestamp('grace_ends_at', { withTimezone: true }),
    /** Downgrade scheduled for the next renewal. Applied when a period rolls over. */
    pendingPlanId: uuid('pending_plan_id').references(() => subscriptionPlans.id, {
      onDelete: 'restrict',
    }),
    pendingInterval: billingInterval('pending_interval'),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'subscriptions_scope_owner',
      sql`(${t.scope} = 'user' and ${t.userId} is not null and ${t.organisationId} is null)
        or (${t.scope} = 'organisation' and ${t.organisationId} is not null and ${t.userId} is null)`,
    ),
    check('subscriptions_price_non_negative', sql`${t.priceMinor} >= 0`),
    check(
      'subscriptions_period_order',
      sql`${t.currentPeriodStart} is null or ${t.currentPeriodEnd} is null or ${t.currentPeriodEnd} > ${t.currentPeriodStart}`,
    ),
    // One live subscription per user and per organisation. `cancelled` is still
    // live: it entitles until the paid-through date.
    uniqueIndex('subscriptions_user_live_key')
      .on(t.userId)
      .where(
        sql`${t.status} in ('pending', 'trialing', 'active', 'past_due', 'suspended', 'cancelled')`,
      ),
    uniqueIndex('subscriptions_organisation_live_key')
      .on(t.organisationId)
      .where(
        sql`${t.status} in ('pending', 'trialing', 'active', 'past_due', 'suspended', 'cancelled')`,
      ),
    index('subscriptions_status_idx').on(t.status, t.currentPeriodEnd),
  ],
);

/** Append-only subscription history. Rows are never updated or deleted. */
export const subscriptionEvents = pgTable(
  'subscription_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    fromStatus: subscriptionStatus('from_status'),
    toStatus: subscriptionStatus('to_status').notNull(),
    reason: text('reason').notNull(),
    actorType: actorType('actor_type').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('subscription_events_subscription_idx').on(t.subscriptionId, t.createdAt)],
);

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: text('number').notNull(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'restrict' }),
    /** Denormalised owner, so invoice scoping never depends on a join. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'restrict',
    }),
    status: invoiceStatus('status').notNull().default('open'),
    currencyCode: char('currency_code', { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: 'restrict' }),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('invoices_number_key').on(t.number),
    index('invoices_user_idx').on(t.userId, t.issuedAt),
    index('invoices_organisation_idx').on(t.organisationId, t.issuedAt),
    check(
      'invoices_owner',
      sql`(${t.userId} is not null and ${t.organisationId} is null)
        or (${t.organisationId} is not null and ${t.userId} is null)`,
    ),
    check(
      'invoices_totals',
      sql`${t.subtotalMinor} >= 0 and ${t.taxMinor} >= 0 and ${t.totalMinor} = ${t.subtotalMinor} + ${t.taxMinor}`,
    ),
  ],
);

export const invoiceLineItems = pgTable(
  'invoice_line_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitAmountMinor: bigint('unit_amount_minor', { mode: 'number' }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    index('invoice_line_items_invoice_idx').on(t.invoiceId, t.sortOrder),
    check('invoice_line_items_quantity_positive', sql`${t.quantity} > 0`),
    check(
      'invoice_line_items_amount',
      sql`${t.unitAmountMinor} >= 0 and ${t.amountMinor} = ${t.unitAmountMinor} * ${t.quantity}`,
    ),
  ],
);

/**
 * What we asked the provider to do. A pending attempt is not a payment: only a
 * verified `payment_transactions` row moves money.
 */
export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    provider: text('provider').notNull(),
    /** Reference we generated and sent to the provider. */
    providerReference: text('provider_reference').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currencyCode: char('currency_code', { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: 'restrict' }),
    status: paymentAttemptStatus('status').notNull().default('pending'),
    /** Caller-supplied key; a retry with the same key returns the same attempt. */
    idempotencyKey: text('idempotency_key').notNull(),
    providerAuthorizationUrl: text('provider_authorization_url'),
    failureReason: text('failure_reason'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    initiatedByUserId: uuid('initiated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_attempts_idempotency_key').on(t.idempotencyKey),
    uniqueIndex('payment_attempts_provider_reference').on(t.provider, t.providerReference),
    index('payment_attempts_invoice_idx').on(t.invoiceId),
    index('payment_attempts_created_idx').on(t.createdAt),
    check('payment_attempts_amount_positive', sql`${t.amountMinor} > 0`),
  ],
);

/** A payment the provider confirmed. Unique per provider transaction id. */
export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: 'restrict' }),
    provider: text('provider').notNull(),
    providerTransactionId: text('provider_transaction_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currencyCode: char('currency_code', { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: 'restrict' }),
    status: paymentTransactionStatus('status').notNull().default('succeeded'),
    /** The provider's own status string, kept verbatim for reconciliation. */
    providerStatus: text('provider_status').notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_transactions_provider_id').on(t.provider, t.providerTransactionId),
    index('payment_transactions_attempt_idx').on(t.attemptId),
    // Verified revenue is reported over a date window.
    index('payment_transactions_verified_idx').on(t.verifiedAt),
    check('payment_transactions_amount_positive', sql`${t.amountMinor} > 0`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => paymentTransactions.id, { onDelete: 'restrict' }),
    provider: text('provider').notNull(),
    providerRefundId: text('provider_refund_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currencyCode: char('currency_code', { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: 'restrict' }),
    status: refundStatus('status').notNull().default('pending'),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('refunds_provider_id').on(t.provider, t.providerRefundId),
    check('refunds_amount_positive', sql`${t.amountMinor} > 0`),
  ],
);

/**
 * Every webhook delivery, including rejected ones. The unique key is the
 * replay guard: a second delivery of the same event changes nothing.
 */
export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    eventType: text('event_type').notNull(),
    signatureValid: boolean('signature_valid').notNull(),
    payloadHash: text('payload_hash').notNull(),
    status: webhookEventStatus('status').notNull().default('received'),
    reason: text('reason'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('payment_webhook_events_event_key').on(t.provider, t.providerEventId),
    index('payment_webhook_events_received_idx').on(t.receivedAt),
  ],
);

/**
 * A period-scoped usage ceiling and the count against it.
 *
 * The counter is the concurrency guard: consumption is a conditional
 * `used = used + 1 where used < limit`, so two simultaneous requests cannot
 * both take the last unit. `limit_snapshot` is refreshed on every touch from
 * the effective plan, so an upgrade raises the ceiling immediately and a
 * downgrade lowers it without touching the usage already recorded.
 */
export const usageCounters = pgTable(
  'usage_counters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectType: usageSubject('subject_type').notNull(),
    /** A user id or an organisation id, depending on `subjectType`. */
    subjectId: uuid('subject_id').notNull(),
    metric: usageMetric('metric').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    used: integer('used').notNull().default(0),
    /** Null means the plan publishes no ceiling (Custom, negotiated). */
    limitSnapshot: integer('limit_snapshot'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('usage_counters_period_key').on(
      t.subjectType,
      t.subjectId,
      t.metric,
      t.periodStart,
    ),
    check('usage_counters_used_non_negative', sql`${t.used} >= 0`),
    check(
      'usage_counters_limit_non_negative',
      sql`${t.limitSnapshot} is null or ${t.limitSnapshot} >= 0`,
    ),
    check('usage_counters_period_order', sql`${t.periodEnd} > ${t.periodStart}`),
  ],
);

/**
 * Append-only record of one metered action. The idempotency key is unique, so a
 * retried request cannot be counted twice; the counter moves in the same
 * transaction as the row, so the two can never disagree.
 */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectType: usageSubject('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    metric: usageMetric('metric').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    /** Caller-supplied and stable across retries, e.g. `auriela:<messageId>`. */
    idempotencyKey: text('idempotency_key').notNull(),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('usage_events_idempotency_key').on(t.idempotencyKey),
    index('usage_events_subject_idx').on(t.subjectType, t.subjectId, t.metric, t.occurredAt),
    check('usage_events_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

/**
 * A closed metered period, kept after the counter stops changing.
 *
 * `usage_counters` is keyed by period start, so a new period gets a new row and
 * the old one is never rewritten. This table records that the period was
 * reconciled against its events and is now historical evidence; the unique key
 * makes rollover idempotent and safe to run concurrently.
 */
export const usagePeriodArchives = pgTable(
  'usage_period_archives',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectType: usageSubject('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    metric: usageMetric('metric').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    /** The counter's final figure, as read inside the rollover transaction. */
    usedFinal: integer('used_final').notNull(),
    /** Rows and summed quantity in `usage_events` for this period. */
    eventsTotal: integer('events_total').notNull(),
    eventQuantity: integer('event_quantity').notNull(),
    /** False when the counter and the event log disagreed; the rows are kept either way. */
    reconciled: boolean('reconciled').notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('usage_period_archives_key').on(
      t.subjectType,
      t.subjectId,
      t.metric,
      t.periodStart,
    ),
    index('usage_period_archives_subject_idx').on(t.subjectType, t.subjectId, t.periodStart),
    check('usage_period_archives_used_non_negative', sql`${t.usedFinal} >= 0`),
    check('usage_period_archives_period_order', sql`${t.periodEnd} > ${t.periodStart}`),
  ],
);

/**
 * A Contact Sales enquiry for a negotiated plan. Stored so a person can be
 * followed up; nothing is sent anywhere automatically, and no price is implied.
 */
export const salesEnquiries = pgTable(
  'sales_enquiries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    organisationName: text('organisation_name'),
    countryCode: char('country_code', { length: 2 }),
    organisationType: text('organisation_type'),
    planInterest: text('plan_interest').notNull().default('custom'),
    seats: integer('seats'),
    message: text('message'),
    status: salesEnquiryStatus('status').notNull().default('new'),
    /** Where the enquiry came from, e.g. `pricing`. */
    source: text('source').notNull().default('pricing'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** The staff member who owns the follow-up. Null means unassigned. */
    assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sales_enquiries_status_idx').on(t.status, t.createdAt),
    index('sales_enquiries_email_idx').on(t.email),
    index('sales_enquiries_assignee_idx').on(t.assignedToUserId, t.status),
    check('sales_enquiries_email_present', sql`length(${t.email}) between 5 and 320`),
    check('sales_enquiries_seats_positive', sql`${t.seats} is null or ${t.seats} > 0`),
  ],
);

/**
 * Internal notes on an enquiry. Staff-only: no customer-facing query reads this
 * table, and the API that serves an enquiry's own record never joins it.
 */
export const salesEnquiryNotes = pgTable(
  'sales_enquiry_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    enquiryId: uuid('enquiry_id')
      .notNull()
      .references(() => salesEnquiries.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sales_enquiry_notes_enquiry_idx').on(t.enquiryId, t.createdAt),
    check('sales_enquiry_notes_body_present', sql`length(${t.body}) between 1 and 4000`),
  ],
);

/** Append-only history of what happened to an enquiry and who did it. */
export const salesEnquiryEvents = pgTable(
  'sales_enquiry_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    enquiryId: uuid('enquiry_id')
      .notNull()
      .references(() => salesEnquiries.id, { onDelete: 'cascade' }),
    kind: salesEnquiryEventKind('kind').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    fromStatus: salesEnquiryStatus('from_status'),
    toStatus: salesEnquiryStatus('to_status'),
    noteId: uuid('note_id').references(() => salesEnquiryNotes.id, { onDelete: 'set null' }),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sales_enquiry_events_enquiry_idx').on(t.enquiryId, t.createdAt),
    check(
      'sales_enquiry_events_status_pair',
      sql`(${t.kind} <> 'status_changed') or (${t.fromStatus} is not null and ${t.toStatus} is not null)`,
    ),
  ],
);
