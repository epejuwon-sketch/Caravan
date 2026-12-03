import { sql } from "drizzle-orm";
import {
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

import {
  eligibilityCriterionType,
  eligibilityRequirement,
  organisationSize,
} from "./enums";
import { administrativeRegions, cities, countries } from "./geography";
import { opportunities } from "./opportunities";
import { applicantTypes, businessStages, organisationTypes, sectors } from "./reference";

/**
 * Structured eligibility criteria.
 *
 * Each row describes one requirement. `requirement` separates hard requirements
 * from preferences, exclusions and unknowns, so an incomplete record is never
 * read as "eligible". A single check constraint enforces that the payload column
 * matching `criterion_type` is present and that unrelated payload columns are
 * empty.
 */

export const eligibilityCriteria = pgTable(
  "eligibility_criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade", onUpdate: "cascade" }),
    criterionType: eligibilityCriterionType("criterion_type").notNull(),
    requirement: eligibilityRequirement("requirement").notNull().default("required"),
    applicantTypeSlug: varchar("applicant_type_slug", { length: 40 }).references(
      () => applicantTypes.slug,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    countryCode: char("country_code", { length: 2 }).references(() => countries.code, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    regionId: uuid("region_id").references(() => administrativeRegions.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    cityId: uuid("city_id").references(() => cities.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    organisationTypeSlug: varchar("organisation_type_slug", { length: 40 }).references(
      () => organisationTypes.slug,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    businessStageSlug: varchar("business_stage_slug", { length: 40 }).references(
      () => businessStages.slug,
      { onDelete: "restrict", onUpdate: "cascade" },
    ),
    sectorSlug: varchar("sector_slug", { length: 40 }).references(() => sectors.slug, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    organisationSize: organisationSize("organisation_size"),
    minOrganisationAgeMonths: integer("min_organisation_age_months"),
    maxOrganisationAgeMonths: integer("max_organisation_age_months"),
    label: varchar("label", { length: 200 }),
    details: text("details"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("eligibility_criteria_opportunity_idx").on(
      table.opportunityId,
      table.sortOrder,
    ),
    index("eligibility_criteria_country_idx").on(table.countryCode),
    index("eligibility_criteria_applicant_type_idx").on(table.applicantTypeSlug),
    check(
      "eligibility_criteria_payload_matches_type",
      sql`case ${table.criterionType}
        when 'applicant_type' then ${table.applicantTypeSlug} is not null and num_nonnulls(${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'country' then ${table.countryCode} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'region' then ${table.regionId} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'city' then ${table.cityId} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'organisation_type' then ${table.organisationTypeSlug} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'business_stage' then ${table.businessStageSlug} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'sector' then ${table.sectorSlug} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'organisation_size' then ${table.organisationSize} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        when 'organisation_age' then (${table.minOrganisationAgeMonths} is not null or ${table.maxOrganisationAgeMonths} is not null) and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}) = 0
        when 'custom' then ${table.label} is not null and num_nonnulls(${table.applicantTypeSlug}, ${table.countryCode}, ${table.regionId}, ${table.cityId}, ${table.organisationTypeSlug}, ${table.businessStageSlug}, ${table.sectorSlug}, ${table.organisationSize}, ${table.minOrganisationAgeMonths}, ${table.maxOrganisationAgeMonths}) = 0
        else false
      end`,
    ),
    check(
      "eligibility_criteria_age_range",
      sql`(${table.minOrganisationAgeMonths} is null or ${table.minOrganisationAgeMonths} >= 0) and (${table.maxOrganisationAgeMonths} is null or ${table.maxOrganisationAgeMonths} >= 0) and (${table.minOrganisationAgeMonths} is null or ${table.maxOrganisationAgeMonths} is null or ${table.maxOrganisationAgeMonths} >= ${table.minOrganisationAgeMonths})`,
    ),
    check(
      "eligibility_criteria_label_not_blank",
      sql`${table.label} is null or length(btrim(${table.label})) > 0`,
    ),
  ],
);

export type EligibilityCriterion = typeof eligibilityCriteria.$inferSelect;
export type NewEligibilityCriterion = typeof eligibilityCriteria.$inferInsert;
