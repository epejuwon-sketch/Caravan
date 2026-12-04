import { sql } from "drizzle-orm";
import {
  bigint,
  char,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { fundingAmountKind } from "./enums";
import { currencies } from "./geography";
import { opportunities } from "./opportunities";
import { opportunityEvidence } from "./opportunity-evidence";

/**
 * One funding statement as the publisher worded it.
 *
 * A programme that offers `N50,000 - N500,000 per beneficiary` and a separate
 * `=N=500,000` maximum produces two rows, not one collapsed range. Nothing here
 * is inferred: `sourceWording` keeps the sentence, `kind` records only what the
 * wording supports, and `evidenceId` ties the statement to the claim that
 * captured it. The normalised `opportunities.funding_*` columns stay empty
 * while the statements disagree or are ambiguous.
 */
export const opportunityFundingAmounts = pgTable(
  "opportunity_funding_amounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: fundingAmountKind("kind").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code, { onDelete: "restrict", onUpdate: "cascade" }),
    /** The applicant group a limit applies to, when the source names one. */
    beneficiaryCategory: varchar("beneficiary_category", { length: 120 }),
    /** Verbatim qualifier, e.g. "per beneficiary", "maximum", "total pool". */
    qualifier: varchar("qualifier", { length: 120 }),
    /**
     * The named tier this figure belongs to, when the publisher names one
     * ("Gold", "Tier 2", "Category A"). Rows that share a label are the same
     * tier; a tier is never inferred from ordering or from two figures.
     */
    tierLabel: varchar("tier_label", { length: 120 }),
    /** The sentence the amount was read from, preserved exactly. */
    sourceWording: text("source_wording").notNull(),
    evidenceId: uuid("evidence_id").references(() => opportunityEvidence.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("opportunity_funding_amounts_opportunity_idx").on(
      table.opportunityId,
      table.sortOrder,
    ),
    check("opportunity_funding_amounts_positive", sql`${table.amountMinor} > 0`),
    check(
      "opportunity_funding_amounts_wording_not_blank",
      sql`length(btrim(${table.sourceWording})) > 0`,
    ),
    check(
      "opportunity_funding_amounts_currency_upper",
      sql`${table.currencyCode} = upper(${table.currencyCode})`,
    ),
  ],
);

export type OpportunityFundingAmount = typeof opportunityFundingAmounts.$inferSelect;
export type NewOpportunityFundingAmount = typeof opportunityFundingAmounts.$inferInsert;
