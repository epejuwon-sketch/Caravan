import { z } from 'zod';
import { applicantType, businessStage, type BusinessStage } from '@/server/db/schema/enums';

export const INDIVIDUAL_APPLICANT_TYPES = [
  'individual',
  'student',
  'researcher',
  'entrepreneur',
] as const;

export const PROFILE_REGISTRATION_STATUSES = [
  'registered',
  'in_progress',
  'unregistered',
  'unknown',
] as const;

/**
 * Form values arrive as strings (or not at all), so every helper ends optional
 * with a default. A missing field is never a validation error; it is simply
 * "not stated", which the matching engine reports as unknown.
 */
function listField(maxItems: number, maxLength: number, label: string) {
  return z
    .string()
    .max(maxItems * (maxLength + 2), `${label} is too long.`)
    .transform((value) =>
      value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    )
    .refine((items) => items.length <= maxItems, `${label}: at most ${maxItems} entries.`)
    .refine(
      (items) => items.every((item) => item.length <= maxLength),
      `${label}: each entry must be ${maxLength} characters or fewer.`,
    )
    .optional()
    .default([]);
}

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length > 0 ? value : null))
    .optional()
    .default(null);

const optionalInt = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .refine(
      (value) =>
        value.length === 0 ||
        (/^\d{1,9}$/.test(value) && Number(value) >= min && Number(value) <= max),
      `${label} must be a whole number between ${min} and ${max}.`,
    )
    .transform((value) => (value.length === 0 ? null : Number(value)))
    .optional()
    .default(null);

const optionalAmount = z
  .string()
  .trim()
  .refine(
    (value) => value.length === 0 || (/^\d{1,15}(\.\d{1,2})?$/.test(value) && Number(value) >= 0),
    'Enter the amount as a number, for example 2500000.',
  )
  .transform((value) => (value.length === 0 ? null : value))
  .optional()
  .default(null);

const booleanField = z
  .union([z.literal('on'), z.literal('true'), z.literal(''), z.undefined()])
  .transform((value) => value === 'on' || value === 'true')
  .optional()
  .default(false);

export const profileInputSchema = z
  .object({
    applicantType: z.enum(applicantType.enumValues),
    countryCode: z
      .string()
      .trim()
      .transform((value) => value.toUpperCase())
      .refine((value) => /^[A-Z]{2}$/.test(value), 'Choose a country.'),
    regionCode: optionalText(32, 'Region'),
    legalStructure: optionalText(120, 'Legal structure'),
    registrationStatus: z.enum(PROFILE_REGISTRATION_STATUSES).optional().default('unknown'),
    registrationTypes: listField(8, 60, 'Registration types'),
    foundedYear: optionalInt(1900, 2100, 'Founding year'),
    businessStage: z
      .union([z.enum(businessStage.enumValues), z.literal('')])
      .transform((value): BusinessStage | null =>
        value.length > 0 ? (value as BusinessStage) : null,
      )
      .optional()
      .default(null),
    sectors: listField(8, 60, 'Sectors'),
    teamSize: optionalInt(0, 1_000_000, 'Team size'),
    annualRevenueAmount: optionalAmount,
    annualRevenueCurrencyCode: z
      .string()
      .trim()
      .transform((value) => (value.length > 0 ? value.toUpperCase() : null))
      .refine(
        (value) => value === null || /^[A-Z]{3}$/.test(value),
        'Currency must be a three-letter code.',
      )
      .optional()
      .default(null),
    coFundingCapacityPercent: optionalInt(0, 100, 'Co-funding capacity'),
    educationLevel: optionalText(80, 'Education level'),
    certifications: listField(8, 60, 'Certifications'),
    projectThemes: listField(8, 60, 'Project themes'),
    fundingPurpose: optionalText(600, 'Funding purpose'),
    ageYears: optionalInt(16, 120, 'Age'),
    matchingEnabled: booleanField,
    useFinancialsForMatching: booleanField,
  })
  .superRefine((value, ctx) => {
    if ((value.annualRevenueAmount === null) !== (value.annualRevenueCurrencyCode === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['annualRevenueCurrencyCode'],
        message: 'Give both the amount and its currency, or neither.',
      });
    }
    if (
      value.ageYears !== null &&
      !(INDIVIDUAL_APPLICANT_TYPES as readonly string[]).includes(value.applicantType)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['ageYears'],
        message: 'Age is only used for individual applicants.',
      });
    }
    if (value.useFinancialsForMatching && value.annualRevenueAmount === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['annualRevenueAmount'],
        message: 'Add your annual revenue, or switch financial matching off.',
      });
    }
  });

export type ProfileInput = z.infer<typeof profileInputSchema>;

export function profileFieldErrors(error: z.ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = typeof issue.path[0] === 'string' ? issue.path[0] : 'form';
    fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
  }
  return fieldErrors;
}

export function isIndividualApplicantType(type: string): boolean {
  return (INDIVIDUAL_APPLICANT_TYPES as readonly string[]).includes(type);
}
