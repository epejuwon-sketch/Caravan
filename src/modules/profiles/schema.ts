import { z } from "zod";

import {
  organisationSize,
  profileFieldState,
  profileOwnerType,
  registrationStatus,
} from "@/modules/database/schema";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();

const slug = z
  .string()
  .trim()
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/, "Use a lowercase slug.");

export const PROFILE_FIELDS = [
  "applicant_type",
  "country",
  "region",
  "city",
  "industry_sector",
  "business_stage",
  "organisation_size",
  "education_level",
  "professional_category",
  "year_established",
  "registration_status",
] as const;

export type ProfileField = (typeof PROFILE_FIELDS)[number];

const fieldStatesSchema = z
  .partialRecord(z.enum(PROFILE_FIELDS), z.enum(profileFieldState.enumValues))
  .optional();

export const profileWriteSchema = z.object({
  ownerType: z.enum(profileOwnerType.enumValues),
  organisationId: z.uuid().optional(),
  applicantTypeSlug: slug,
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Use a two-letter country code.")
    .nullable()
    .optional(),
  regionId: z.uuid().nullable().optional(),
  cityId: z.uuid().nullable().optional(),
  industrySectorSlug: slug.nullable().optional(),
  businessStageSlug: slug.nullable().optional(),
  organisationSize: z.enum(organisationSize.enumValues).nullable().optional(),
  educationLevel: optionalText(60),
  professionalCategory: optionalText(80),
  yearEstablished: z.coerce.number().int().min(1900).max(2100).nullable().optional(),
  registrationStatus: z.enum(registrationStatus.enumValues).nullable().optional(),
  fundingObjectives: z.array(z.string().trim().min(2).max(120)).max(10).optional(),
  sectors: z.array(slug).max(10).optional(),
  fieldStates: fieldStatesSchema,
});

export type ProfileWriteInput = z.infer<typeof profileWriteSchema>;

/**
 * A profile may be saved at any level of completeness. What is refused is a
 * contradiction: an organisation profile without an organisation, an
 * individual profile that names one, or a "confirmed" state with no value.
 */
export function validateProfileInput(input: ProfileWriteInput): string | null {
  if (input.ownerType === "organisation" && !input.organisationId) {
    return "An organisation profile needs an organisation.";
  }
  if (input.ownerType === "individual" && input.organisationId) {
    return "An individual profile cannot belong to an organisation.";
  }
  const valueByField: Record<ProfileField, unknown> = {
    applicant_type: input.applicantTypeSlug,
    country: input.countryCode,
    region: input.regionId,
    city: input.cityId,
    industry_sector: input.industrySectorSlug,
    business_stage: input.businessStageSlug,
    organisation_size: input.organisationSize,
    education_level: input.educationLevel,
    professional_category: input.professionalCategory,
    year_established: input.yearEstablished,
    registration_status: input.registrationStatus,
  };
  for (const [field, state] of Object.entries(input.fieldStates ?? {})) {
    if (state === "confirmed") {
      const value = valueByField[field as ProfileField];
      if (value === null || value === undefined) {
        return `"${field}" is marked confirmed but has no value.`;
      }
    }
  }
  return null;
}
