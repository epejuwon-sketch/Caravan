import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { applications } from "./applications";
import {
  actionPriority,
  applicationDueSource,
  applicationNoteVisibility,
  applicationQuestionType,
  applicationResponseStatus,
  applicationTaskKind,
  applicationTaskStatus,
  awardStatus,
  awardVerificationStatus,
  budgetContribution,
  disbursementStatus,
} from "./enums";
import { currencies } from "./geography";
import { users } from "./users";

/**
 * Application preparation records: questions, responses, budget, awards,
 * disbursements, tasks and notes.
 *
 * Everything that could be mistaken for money has an explicit status, because a
 * planned instalment, an amount the funder offered and money actually received
 * are three different facts. Amounts are integer minor units, never floats.
 */

export const applicationQuestions = pgTable(
  "application_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    position: integer("position").notNull().default(0),
    prompt: text("prompt").notNull(),
    guidance: text("guidance"),
    questionType: applicationQuestionType("question_type").notNull().default("text"),
    required: boolean("required").notNull().default(true),
    wordLimit: integer("word_limit"),
    characterLimit: integer("character_limit"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("application_questions_application_idx").on(
      table.applicationId,
      table.position,
    ),
    check(
      "application_questions_prompt_not_blank",
      sql`length(btrim(${table.prompt})) > 0`,
    ),
    check(
      "application_questions_limits_positive",
      sql`(${table.wordLimit} is null or ${table.wordLimit} > 0) and (${table.characterLimit} is null or ${table.characterLimit} > 0)`,
    ),
  ],
);

export const applicationResponses = pgTable(
  "application_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => applicationQuestions.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    body: text("body").notNull().default(""),
    status: applicationResponseStatus("status").notNull().default("draft"),
    version: integer("version").notNull().default(1),
    editedByUserId: uuid("edited_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("application_responses_question_unique_idx").on(table.questionId),
    index("application_responses_application_idx").on(table.applicationId),
    check("application_responses_version_positive", sql`${table.version} > 0`),
  ],
);

export const applicationResponseVersions = pgTable(
  "application_response_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    responseId: uuid("response_id")
      .notNull()
      .references(() => applicationResponses.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    version: integer("version").notNull(),
    body: text("body").notNull(),
    status: applicationResponseStatus("status").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("application_response_versions_unique_idx").on(
      table.responseId,
      table.version,
    ),
  ],
);

export const applicationFundingRequests = pgTable(
  "application_funding_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    requestedAmountMinor: bigint("requested_amount_minor", { mode: "number" }),
    currencyCode: char("currency_code", { length: 3 }).references(() => currencies.code, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("application_funding_requests_application_unique_idx").on(
      table.applicationId,
    ),
    check(
      "application_funding_requests_amount_positive",
      sql`${table.requestedAmountMinor} is null or ${table.requestedAmountMinor} > 0`,
    ),
    check(
      "application_funding_requests_currency_upper",
      sql`${table.currencyCode} is null or ${table.currencyCode} = upper(${table.currencyCode})`,
    ),
  ],
);

export const applicationBudgetItems = pgTable(
  "application_budget_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    position: integer("position").notNull().default(0),
    label: varchar("label", { length: 200 }).notNull(),
    description: text("description"),
    justification: text("justification"),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("1"),
    unitCostMinor: bigint("unit_cost_minor", { mode: "number" }).notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    contribution: budgetContribution("contribution").notNull().default("requested"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("application_budget_items_application_idx").on(
      table.applicationId,
      table.position,
    ),
    check(
      "application_budget_items_label_not_blank",
      sql`length(btrim(${table.label})) > 0`,
    ),
    check(
      "application_budget_items_non_negative",
      sql`${table.unitCostMinor} >= 0 and ${table.totalMinor} >= 0`,
    ),
    check("application_budget_items_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

export const applicationAwards = pgTable(
  "application_awards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    status: awardStatus("status").notNull().default("offered"),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    awardedAt: timestamp("awarded_at", { withTimezone: true }).notNull(),
    funderReference: varchar("funder_reference", { length: 120 }),
    conditions: text("conditions"),
    reportingObligations: text("reporting_obligations"),
    /** Where the award evidence came from; never a generated statement. */
    evidenceNote: text("evidence_note").notNull(),
    verificationStatus: awardVerificationStatus("verification_status")
      .notNull()
      .default("unverified"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("application_awards_application_unique_idx").on(table.applicationId),
    check("application_awards_amount_positive", sql`${table.amountMinor} > 0`),
    check(
      "application_awards_currency_upper",
      sql`${table.currencyCode} = upper(${table.currencyCode})`,
    ),
    check(
      "application_awards_evidence_not_blank",
      sql`length(btrim(${table.evidenceNote})) > 0`,
    ),
    check(
      "application_awards_review_matches_status",
      sql`(${table.verificationStatus} = 'unverified' and ${table.reviewedByUserId} is null and ${table.reviewedAt} is null) or (${table.verificationStatus} = 'reviewed' and ${table.reviewedByUserId} is not null and ${table.reviewedAt} is not null)`,
    ),
  ],
);

export const applicationDisbursements = pgTable(
  "application_disbursements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    awardId: uuid("award_id")
      .notNull()
      .references(() => applicationAwards.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    sequence: integer("sequence").notNull().default(1),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    status: disbursementStatus("status").notNull().default("planned"),
    plannedAt: timestamp("planned_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    evidenceNote: text("evidence_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("application_disbursements_sequence_unique_idx").on(
      table.awardId,
      table.sequence,
    ),
    check("application_disbursements_amount_positive", sql`${table.amountMinor} > 0`),
    check("application_disbursements_sequence_positive", sql`${table.sequence} > 0`),
    check(
      "application_disbursements_currency_upper",
      sql`${table.currencyCode} = upper(${table.currencyCode})`,
    ),
    check(
      "application_disbursements_status_evidence",
      sql`(${table.status} = 'planned' and ${table.confirmedAt} is null and ${table.receivedAt} is null) or (${table.status} = 'confirmed' and ${table.confirmedAt} is not null and ${table.receivedAt} is null) or (${table.status} = 'received' and ${table.receivedAt} is not null)`,
    ),
  ],
);

export const applicationTasks = pgTable(
  "application_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: applicationTaskKind("kind").notNull().default("task"),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    status: applicationTaskStatus("status").notNull().default("open"),
    priority: actionPriority("priority").notNull().default("medium"),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    /** A funder deadline must stay distinguishable from a self-set reminder. */
    dueSource: applicationDueSource("due_source").notNull().default("applicant"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("application_tasks_application_idx").on(table.applicationId, table.status),
    check("application_tasks_title_not_blank", sql`length(btrim(${table.title})) > 0`),
    check(
      "application_tasks_completion_matches_status",
      sql`(${table.status} = 'done') = (${table.completedAt} is not null)`,
    ),
  ],
);

export const applicationNotes = pgTable(
  "application_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade", onUpdate: "cascade" }),
    visibility: applicationNoteVisibility("visibility").notNull().default("applicant"),
    body: text("body").notNull(),
    authorUserId: uuid("author_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("application_notes_application_idx").on(table.applicationId, table.createdAt),
    check("application_notes_body_not_blank", sql`length(btrim(${table.body})) > 0`),
  ],
);

export type ApplicationQuestion = typeof applicationQuestions.$inferSelect;
export type ApplicationResponse = typeof applicationResponses.$inferSelect;
export type ApplicationResponseVersion = typeof applicationResponseVersions.$inferSelect;
export type ApplicationFundingRequest = typeof applicationFundingRequests.$inferSelect;
export type ApplicationBudgetItem = typeof applicationBudgetItems.$inferSelect;
export type ApplicationAward = typeof applicationAwards.$inferSelect;
export type ApplicationDisbursement = typeof applicationDisbursements.$inferSelect;
export type ApplicationTask = typeof applicationTasks.$inferSelect;
export type ApplicationNote = typeof applicationNotes.$inferSelect;
