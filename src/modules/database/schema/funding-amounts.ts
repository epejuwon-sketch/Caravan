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
 *
 * A statement is either money (`amountMinor` + `currencyCode`) or a rate
 * (`basisPoints`), never both: "up to 60% of eligible costs" is a different
 * fact from "up to N500,000" and collapsing the two would misstate one.
 */
export const opportunityFundingAmounts = pgTable(
  "opportunity_funding_amounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: fundingAmountKind("kind").notNull(),
    /** Null only for a rate statement, which carries `basisPoints` instead. */
    amountMinor: bigint("amount_minor", { mode: "number" }),
    /** A stated percentage, in hundredths of a percent: 6000 is 60%. */
    basisPoints: integer("basis_points"),
    currencyCode: char("currency_code", { length: 3 }).references(() => currencies.code, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    /** The applicant group a limit applies to, when the source names one. */
    beneficiaryCategory: varchar("beneficiary_category", { length: 120 }),
    /** Verbatim qualifier, e.g. "per beneficiary", "maximum", "total pool". */
    qualifier: varchar("qualifier", { length: 120 }),
    /** What the figure is measured over, when the source says: per year, total. */
    period: varchar("period", { length: 40 }),
    /** How many awards the figure covers, when the source states a count. */
    awardCount: integer("award_count"),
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
    check(
      "opportunity_funding_amounts_one_value",
      sql`(${table.amountMinor} is null) <> (${table.basisPoints} is null)`,
    ),
    check(
      "opportunity_funding_amounts_positive",
      sql`${table.amountMinor} is null or ${table.amountMinor} > 0`,
    ),
    check(
      "opportunity_funding_amounts_rate_range",
      sql`${table.basisPoints} is null or (${table.basisPoints} > 0 and ${table.basisPoints} <= 10000)`,
    ),
    check(
      "opportunity_funding_amounts_rate_kind",
      // Compared as text so the constraint can be added in the same migration
      // that introduces the enum values.
      sql`${table.basisPoints} is null or ${table.kind}::text in ('funding_percentage', 'match_requirement')`,
    ),
    check(
      "opportunity_funding_amounts_money_has_currency",
      sql`${table.amountMinor} is null or ${table.currencyCode} is not null`,
    ),
    check(
      "opportunity_funding_amounts_award_count_positive",
      sql`${table.awardCount} is null or ${table.awardCount} > 0`,
    ),
    check(
      "opportunity_funding_amounts_wording_not_blank",
      sql`length(btrim(${table.sourceWording})) > 0`,
    ),
    check(
      "opportunity_funding_amounts_currency_upper",
      sql`${table.currencyCode} is null or ${table.currencyCode} = upper(${table.currencyCode})`,
    ),
  ],
);

export type OpportunityFundingAmount = typeof opportunityFundingAmounts.$inferSelect;
export type NewOpportunityFundingAmount = typeof opportunityFundingAmounts.$inferInsert;
