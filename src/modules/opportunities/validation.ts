import { z } from "zod";

import { isPresent } from "./availability";
import {
  evidenceClaim,
  evidenceSourceType,
  financialInstrument,
  fundingStructure,
  geographicScope,
  opportunityType,
  providerStatus,
  providerVerificationStatus,
  sourceReliability,
} from "@/modules/database/schema";

/**
 * Input contracts for the opportunity registry.
 *
 * These schemas mirror the database checks rather than replacing them: the
 * database remains the final guard, and validation here exists so a caller gets
 * a specific message instead of a constraint violation.
 */

const slug = z
  .string()
  .trim()
  .min(2)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase words separated by hyphens.");

const providerSlug = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and hyphens.");

const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s]+$/, "Enter a full http or https URL.");

const shortText = z.string().trim().min(1).max(400);
const longText = z.string().trim().min(1).max(20_000);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();

const minorUnits = z.number().int().min(0).max(1_000_000_000_000_000);
const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a three-letter ISO 4217 currency code.");

export const providerInputSchema = z.object({
  slug: providerSlug,
  officialName: z.string().trim().min(2).max(200),
  displayName: z.string().trim().min(1).max(200).optional(),
  providerTypeSlug: z.string().trim().min(2).max(40),
  officialWebsiteUrl: httpUrl,
  contactUrl: httpUrl.nullable().optional(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  description: optionalText(4000),
  geographicCoverage: optionalText(200),
  status: z.enum(providerStatus.enumValues).optional(),
  verificationStatus: z.enum(providerVerificationStatus.enumValues).optional(),
});
export type ProviderInput = z.infer<typeof providerInputSchema>;

export const providerUpdateSchema = providerInputSchema
  .omit({ slug: true })
  .partial()
  .extend({ duplicateOfProviderId: z.uuid().nullable().optional() });
export type ProviderUpdate = z.infer<typeof providerUpdateSchema>;

export const providerSourceSchema = z.object({
  providerId: z.uuid(),
  sourceUrl: httpUrl,
  sourceTitle: z.string().trim().min(1).max(300),
  sourceType: z.enum(evidenceSourceType.enumValues),
  retrievedAt: z.date(),
  lastCheckedAt: z.date(),
});
export type ProviderSourceInput = z.infer<typeof providerSourceSchema>;

const moneyFields = {
  fundingMinMinor: minorUnits.nullable().optional(),
  fundingMaxMinor: minorUnits.nullable().optional(),
  fixedAwardMinor: minorUnits.nullable().optional(),
  currencyCode: currencyCode.nullable().optional(),
  fundingStructure: z.enum(fundingStructure.enumValues).nullable().optional(),
  cofundingRequired: z.boolean().nullable().optional(),
  matchingRequired: z.boolean().nullable().optional(),
};

const dateFields = {
  announcementAt: z.date().nullable().optional(),
  opensAt: z.date().nullable().optional(),
  closesAt: z.date().nullable().optional(),
  rollingDeadline: z.boolean().optional(),
  programmeStartAt: z.date().nullable().optional(),
  programmeEndAt: z.date().nullable().optional(),
  deadlineTimezone: z.string().trim().min(1).max(64).optional(),
};

const applicationFields = {
  geographicScope: z.enum(geographicScope.enumValues).optional(),
  geographicRestrictions: optionalText(1000),
  remoteParticipation: z.boolean().nullable().optional(),
  applicationInstructions: optionalText(10_000),
  applicationUrl: httpUrl.nullable().optional(),
  informationUrl: httpUrl.nullable().optional(),
};

function refineDates(
  value: {
    opensAt?: Date | null | undefined;
    closesAt?: Date | null | undefined;
    rollingDeadline?: boolean | undefined;
    programmeStartAt?: Date | null | undefined;
    programmeEndAt?: Date | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.opensAt && value.closesAt && value.closesAt <= value.opensAt) {
    ctx.addIssue({
      code: "custom",
      path: ["closesAt"],
      message: "The closing date must be after the opening date.",
    });
  }
  if (value.rollingDeadline && value.closesAt) {
    ctx.addIssue({
      code: "custom",
      path: ["closesAt"],
      message: "A rolling programme cannot also have a closing date.",
    });
  }
  if (
    value.programmeStartAt &&
    value.programmeEndAt &&
    value.programmeEndAt <= value.programmeStartAt
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["programmeEndAt"],
      message: "The programme end must be after its start.",
    });
  }
}

function refineMoney(
  value: {
    fundingMinMinor?: number | null | undefined;
    fundingMaxMinor?: number | null | undefined;
    fixedAwardMinor?: number | null | undefined;
    currencyCode?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const hasRange = isPresent(value.fundingMinMinor) || isPresent(value.fundingMaxMinor);
  if (hasRange && isPresent(value.fixedAwardMinor)) {
    ctx.addIssue({
      code: "custom",
      path: ["fixedAwardMinor"],
      message: "A fixed award cannot be combined with a funding range.",
    });
  }
  if (
    isPresent(value.fundingMinMinor) &&
    isPresent(value.fundingMaxMinor) &&
    value.fundingMaxMinor < value.fundingMinMinor
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["fundingMaxMinor"],
      message: "The maximum must not be below the minimum.",
    });
  }
  if ((hasRange || isPresent(value.fixedAwardMinor)) && !value.currencyCode) {
    ctx.addIssue({
      code: "custom",
      path: ["currencyCode"],
      message: "An amount needs a currency.",
    });
  }
}

const opportunityFields = {
  slug,
  title: z.string().trim().min(3).max(200),
  summary: shortText,
  description: longText,
  providerId: z.uuid(),
  opportunityType: z.enum(opportunityType.enumValues),
  financialInstrument: z.enum(financialInstrument.enumValues).optional(),
  ...dateFields,
  ...moneyFields,
  ...applicationFields,
  categorySlugs: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
  countryCodes: z
    .array(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{2}$/),
    )
    .max(50)
    .optional(),
  beneficiaryTypeSlugs: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  requiredDocumentSlugs: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
};

const opportunityDraftObject = z.object(opportunityFields);

export const opportunityDraftSchema = opportunityDraftObject.superRefine((value, ctx) => {
  refineDates(value, ctx);
  refineMoney(value, ctx);
});
export type OpportunityDraftInput = z.infer<typeof opportunityDraftSchema>;

export const opportunityUpdateSchema = z
  .object(opportunityFields)
  .omit({ slug: true })
  .partial()
  .superRefine((value, ctx) => {
    refineDates(value, ctx);
    refineMoney(value, ctx);
  });
export type OpportunityUpdate = z.infer<typeof opportunityUpdateSchema>;

export const classificationSchema = z.object({
  categorySlugs: z.array(z.string().trim().min(1).max(48)).max(20).optional(),
  requiredDocumentSlugs: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  countryCodes: z
    .array(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{2}$/),
    )
    .max(50)
    .optional(),
  beneficiaryTypeSlugs: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
});
export type ClassificationInput = z.infer<typeof classificationSchema>;

export const opportunitySourceSchema = z
  .object({
    opportunityId: z.uuid(),
    sourceUrl: httpUrl,
    canonicalUrl: httpUrl.nullable().optional(),
    sourceTitle: z.string().trim().min(1).max(300),
    sourceType: z.enum(evidenceSourceType.enumValues),
    publisherName: z.string().trim().min(1).max(200).nullable().optional(),
    publishedAt: z.date().nullable().optional(),
    reliability: z.enum(sourceReliability.enumValues).optional(),
    retrievedAt: z.date(),
    lastCheckedAt: z.date(),
    contentSha256: z
      .string()
      .trim()
      .regex(/^[0-9a-f]{64}$/)
      .nullable()
      .optional(),
  })
  .refine((value) => value.lastCheckedAt >= value.retrievedAt, {
    path: ["lastCheckedAt"],
    message: "The check time cannot precede retrieval.",
  });
export type OpportunitySourceInput = z.infer<typeof opportunitySourceSchema>;

export const evidenceClaimSchema = z
  .object({
    opportunityId: z.uuid(),
    sourceId: z.uuid(),
    claim: z.enum(evidenceClaim.enumValues),
    valueText: optionalText(2000),
    excerpt: optionalText(4000),
    sourceLocation: optionalText(500),
    capturedAt: z.date().optional(),
  })
  .refine((value) => Boolean(value.valueText) || Boolean(value.excerpt), {
    path: ["excerpt"],
    message: "Record the value, the quoted excerpt, or both.",
  });
export type EvidenceClaimInput = z.infer<typeof evidenceClaimSchema>;

export const sourceReviewSchema = z
  .object({
    sourceId: z.uuid(),
    reviewerUserId: z.uuid(),
    note: optionalText(1000),
  })
  .strict();

export type SourceReviewInput = z.infer<typeof sourceReviewSchema>;

const criterionPayload = {
  applicantTypeSlug: z.string().trim().min(1).max(40).nullable().optional(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  regionId: z.uuid().nullable().optional(),
  cityId: z.uuid().nullable().optional(),
  organisationTypeSlug: z.string().trim().min(1).max(40).nullable().optional(),
  businessStageSlug: z.string().trim().min(1).max(40).nullable().optional(),
  sectorSlug: z.string().trim().min(1).max(40).nullable().optional(),
  organisationSize: z.enum(["micro", "small", "medium", "large"]).nullable().optional(),
  minOrganisationAgeMonths: z.number().int().min(0).max(1200).nullable().optional(),
  maxOrganisationAgeMonths: z.number().int().min(0).max(1200).nullable().optional(),
};

export const eligibilityCriteriaSchema = z.object({
  criteria: z
    .array(
      z.object({
        criterionType: z.enum([
          "applicant_type",
          "country",
          "region",
          "city",
          "organisation_type",
          "business_stage",
          "sector",
          "organisation_size",
          "organisation_age",
          "custom",
        ]),
        requirement: z.enum(["required", "preferred", "excluded", "unknown"]),
        label: z.string().trim().min(1).max(200).nullable().optional(),
        details: z.string().trim().max(4000).nullable().optional(),
        sortOrder: z.number().int().min(0).max(1000).optional(),
        ...criterionPayload,
      }),
    )
    .max(50)
    .superRefine((criteria, ctx) => {
      criteria.forEach((criterion, index) => {
        if (criterion.criterionType === "custom" && !criterion.label) {
          ctx.addIssue({
            code: "custom",
            path: [index, "label"],
            message: "A custom criterion needs a short label.",
          });
        }
      });
    }),
});
export type EligibilityCriteriaInput = z.infer<typeof eligibilityCriteriaSchema>;

export const catalogueQuerySchema = z.object({
  query: z.string().trim().max(200).optional(),
  categorySlug: z.string().trim().max(48).optional(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  beneficiaryTypeSlug: z.string().trim().max(40).optional(),
  fundingStructure: z.enum(fundingStructure.enumValues).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export type CatalogueQuery = z.infer<typeof catalogueQuerySchema>;
