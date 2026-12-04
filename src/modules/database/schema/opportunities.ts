import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  customType,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import {
  actorType,
  documentPrivacyClass,
  financialInstrument,
  fundingStructure,
  geographicScope,
  opportunityStatus,
  opportunityType,
} from "./enums";
import { currencies, countries } from "./geography";
import { applicantTypes, documentCategories, fundingCategories } from "./reference";
import { fundingProviders } from "./funding-providers";
import { users } from "./users";

/**
 * Opportunities.
 *
 * Money is stored as an exact integer number of minor units plus an ISO 4217
 * currency code. The JavaScript-safe ceiling is enforced so a value can never
 * silently lose precision on its way through the API.
 *
 * Publication is guarded twice: a check constraint on the status history (only
 * a human actor may move a record to VERIFIED or PUBLISHED) and a trigger that
 * refuses PUBLISHED without at least one accepted source evidence row.
 */

const SAFE_MINOR_UNITS = sql`1000000000000000`;

/**
 * Maintained by `opportunities_search_vector_refresh()` in migration 0012.
 * Weighted: title and provider A, summary B, description C, instructions D.
 */
const searchVector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

export const opportunities = pgTable(
  "opportunities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 160 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    summary: varchar("summary", { length: 400 }).notNull(),
    description: text("description").notNull(),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => fundingProviders.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    opportunityType: opportunityType("opportunity_type").notNull(),
    /**
     * What the applicant receives, independent of the category. Nullable only
     * for records created before the column existed; new records must supply it.
     */
    financialInstrument: financialInstrument("financial_instrument"),
    status: opportunityStatus("status").notNull().default("draft"),
    announcementAt: timestamp("announcement_at", { withTimezone: true }),
    opensAt: timestamp("opens_at", { withTimezone: true }),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    /** True only when the source says applications are accepted continuously. */
    rollingDeadline: boolean("rolling_deadline").notNull().default(false),
    programmeStartAt: timestamp("programme_start_at", { withTimezone: true }),
    programmeEndAt: timestamp("programme_end_at", { withTimezone: true }),
    /** When a human or job last confirmed the source still says this. */
    lastSourceCheckedAt: timestamp("last_source_checked_at", { withTimezone: true }),
    deadlineTimezone: varchar("deadline_timezone", { length: 64 })
      .notNull()
      .default("Africa/Lagos"),
    fundingMinMinor: bigint("funding_min_minor", { mode: "number" }),
    fundingMaxMinor: bigint("funding_max_minor", { mode: "number" }),
    /** An explicitly stated single award, never a derived ceiling. */
    fixedAwardMinor: bigint("fixed_award_minor", { mode: "number" }),
    fundingStructure: fundingStructure("funding_structure"),
    cofundingRequired: boolean("cofunding_required"),
    matchingRequired: boolean("matching_required"),
    currencyCode: char("currency_code", { length: 3 }).references(() => currencies.code, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    geographicScope: geographicScope("geographic_scope").notNull().default("national"),
    /** Free text only when the source states a restriction not captured by scope. */
    geographicRestrictions: text("geographic_restrictions"),
    remoteParticipation: boolean("remote_participation"),
    applicationInstructions: text("application_instructions"),
    applicationUrl: text("application_url"),
    informationUrl: text("information_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * Set when a reviewer confirms this record duplicates another. The record is
     * kept (with its sources and evidence) but archived, so it can never be
     * published and the mapping can be reversed.
     */
    mergedIntoOpportunityId: uuid("merged_into_opportunity_id").references(
      (): AnyPgColumn => opportunities.id,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    searchVector: searchVector("search_vector")
      .notNull()
      .default(sql`''::tsvector`),
  },
  (table) => [
    uniqueIndex("opportunities_slug_unique_idx").on(table.slug),
    index("opportunities_status_closes_idx").on(table.status, table.closesAt),
    index("opportunities_provider_idx").on(table.providerId, table.status),
    index("opportunities_instrument_idx").on(table.financialInstrument, table.status),
    index("opportunities_published_idx")
      .on(table.publishedAt)
      .where(sql`${table.status} = 'published'`),
    check("opportunities_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`),
    check(
      "opportunities_text_not_blank",
      sql`length(btrim(${table.title})) > 0 and length(btrim(${table.summary})) > 0 and length(btrim(${table.description})) > 0`,
    ),
    check(
      "opportunities_deadline_order",
      sql`${table.opensAt} is null or ${table.closesAt} is null or ${table.closesAt} > ${table.opensAt}`,
    ),
    check(
      "opportunities_funding_non_negative",
      sql`(${table.fundingMinMinor} is null or ${table.fundingMinMinor} >= 0) and (${table.fundingMaxMinor} is null or ${table.fundingMaxMinor} >= 0)`,
    ),
    check(
      "opportunities_funding_order",
      sql`${table.fundingMinMinor} is null or ${table.fundingMaxMinor} is null or ${table.fundingMaxMinor} >= ${table.fundingMinMinor}`,
    ),
    check(
      "opportunities_funding_ceiling",
      sql`(${table.fundingMinMinor} is null or ${table.fundingMinMinor} <= ${SAFE_MINOR_UNITS}) and (${table.fundingMaxMinor} is null or ${table.fundingMaxMinor} <= ${SAFE_MINOR_UNITS})`,
    ),
    check(
      "opportunities_fixed_award_non_negative",
      sql`${table.fixedAwardMinor} is null or (${table.fixedAwardMinor} >= 0 and ${table.fixedAwardMinor} <= ${SAFE_MINOR_UNITS})`,
    ),
    check(
      "opportunities_fixed_award_excludes_range",
      sql`${table.fixedAwardMinor} is null or (${table.fundingMinMinor} is null and ${table.fundingMaxMinor} is null)`,
    ),
    check(
      "opportunities_instrument_matches_category",
      sql`(${table.opportunityType}::text <> 'tender' or ${table.financialInstrument} is null or ${table.financialInstrument} = 'procurement_contract')
        and (${table.opportunityType}::text <> 'procurement_contract' or ${table.financialInstrument} is null or ${table.financialInstrument} = 'procurement_contract')
        and (${table.opportunityType}::text <> 'scholarship' or ${table.financialInstrument} is null or ${table.financialInstrument} = 'scholarship_award')
        and (${table.opportunityType}::text <> 'fellowship' or ${table.financialInstrument} is null or ${table.financialInstrument} = 'fellowship_award')
        and (${table.opportunityType}::text <> 'loan' or ${table.financialInstrument} is null or ${table.financialInstrument} = 'loan')
        and (${table.opportunityType}::text <> 'equity_investment' or ${table.financialInstrument} is null or ${table.financialInstrument} = 'equity_investment')`,
    ),
    check(
      "opportunities_programme_dates_ordered",
      sql`${table.programmeStartAt} is null or ${table.programmeEndAt} is null or ${table.programmeEndAt} > ${table.programmeStartAt}`,
    ),
    check(
      "opportunities_rolling_has_no_deadline",
      sql`not ${table.rollingDeadline} or ${table.closesAt} is null`,
    ),
    check(
      "opportunities_funding_requires_currency",
      sql`(${table.fundingMinMinor} is null and ${table.fundingMaxMinor} is null and ${table.fixedAwardMinor} is null) or ${table.currencyCode} is not null`,
    ),
    check(
      "opportunities_application_url_scheme",
      sql`${table.applicationUrl} is null or ${table.applicationUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "opportunities_information_url_scheme",
      sql`${table.informationUrl} is null or ${table.informationUrl} ~ '^https?://[^[:space:]]+$'`,
    ),
    check(
      "opportunities_published_at_matches_status",
      sql`(${table.status} not in ('published', 'expired', 'suspended', 'withdrawn') or ${table.publishedAt} is not null) and (${table.status} not in ('draft', 'pending_review', 'verified', 'rejected') or ${table.publishedAt} is null)`,
    ),
    check(
      "opportunities_merge_not_self",
      sql`${table.mergedIntoOpportunityId} is null or ${table.mergedIntoOpportunityId} <> ${table.id}`,
    ),
    check(
      "opportunities_merged_not_published",
      sql`${table.mergedIntoOpportunityId} is null or ${table.status} <> 'published'`,
    ),
    check(
      "opportunities_archived_at_matches_status",
      sql`(${table.status} = 'archived') = (${table.archivedAt} is not null)`,
    ),
  ],
);

export const opportunityCategories = pgTable(
  "opportunity_categories",
  {
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    categorySlug: varchar("category_slug", { length: 48 })
      .notNull()
      .references(() => fundingCategories.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.categorySlug] }),
    index("opportunity_categories_category_idx").on(table.categorySlug),
  ],
);

export const opportunityCountries = pgTable(
  "opportunity_countries",
  {
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    countryCode: char("country_code", { length: 2 })
      .notNull()
      .references(() => countries.code, { onDelete: "restrict", onUpdate: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.countryCode] }),
    index("opportunity_countries_country_idx").on(table.countryCode),
  ],
);

/**
 * Beneficiary classes an opportunity is open to. This is a stated claim from
 * the source, not an inference from the provider's general description.
 */
export const opportunityBeneficiaryTypes = pgTable(
  "opportunity_beneficiary_types",
  {
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    applicantTypeSlug: varchar("applicant_type_slug", { length: 40 })
      .notNull()
      .references(() => applicantTypes.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.applicantTypeSlug] }),
    index("opportunity_beneficiary_types_type_idx").on(table.applicantTypeSlug),
  ],
);

/**
 * Documents an applicant must supply. This is a stated requirement from the
 * source, not a generic checklist attached to every programme.
 */
export const opportunityRequiredDocuments = pgTable(
  "opportunity_required_documents",
  {
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    documentCategorySlug: varchar("document_category_slug", { length: 40 })
      .notNull()
      .references(() => documentCategories.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    /** Only applicants of this type must supply the document, when the funder says so. */
    applicantTypeSlug: varchar("applicant_type_slug", { length: 40 }).references(
      () => applicantTypes.slug,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    label: varchar("label", { length: 200 }),
    description: text("description"),
    mandatory: boolean("mandatory").notNull().default(true),
    acceptedFormats: text("accepted_formats")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    requiresExpiry: boolean("requires_expiry").notNull().default(false),
    requiresVerification: boolean("requires_verification").notNull().default(true),
    privacyClass: documentPrivacyClass("privacy_class").notNull().default("confidential"),
    retentionPolicyRef: varchar("retention_policy_ref", { length: 80 }),
    /**
     * Evidence that states the requirement. Kept as a plain uuid to avoid a
     * module cycle with `opportunity-evidence`; integrity is enforced by the
     * writer, which resolves the claim before inserting.
     */
    sourceEvidenceId: uuid("source_evidence_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.documentCategorySlug] }),
    index("opportunity_required_documents_category_idx").on(table.documentCategorySlug),
    check(
      "opportunity_required_documents_label_not_blank",
      sql`${table.label} is null or length(btrim(${table.label})) > 0`,
    ),
  ],
);

export const opportunityStatusHistory = pgTable(
  "opportunity_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "restrict", onUpdate: "cascade" }),
    fromStatus: opportunityStatus("from_status"),
    toStatus: opportunityStatus("to_status").notNull(),
    actorType: actorType("actor_type").notNull(),
    // Append-only history: a deleted user must not rewrite it, so no cascade.
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "no action",
      onUpdate: "cascade",
    }),
    evidenceId: uuid("evidence_id"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("opportunity_status_history_opportunity_idx").on(
      table.opportunityId,
      table.createdAt,
    ),
    check(
      "opportunity_status_history_human_required",
      sql`${table.toStatus} not in ('verified', 'published') or (${table.actorType} = 'user' and ${table.actorUserId} is not null)`,
    ),
    check(
      "opportunity_status_history_change_is_real",
      sql`${table.fromStatus} is null or ${table.fromStatus} <> ${table.toStatus}`,
    ),
    check(
      "opportunity_status_history_user_actor",
      sql`${table.actorType} <> 'user' or ${table.actorUserId} is not null`,
    ),
  ],
);

export type Opportunity = typeof opportunities.$inferSelect;
export type NewOpportunity = typeof opportunities.$inferInsert;
export type OpportunityStatusHistoryRow = typeof opportunityStatusHistory.$inferSelect;
export type OpportunityBeneficiaryType = typeof opportunityBeneficiaryTypes.$inferSelect;
