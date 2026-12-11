import { z } from 'zod';
import {
  applicantType,
  dataConfidence,
  eligibilityKind,
  fundingCertainty,
  fundingModel,
  fundingType,
  geographicScope,
} from '@/server/db/schema/enums';

const slug = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens.');

/** Amounts are normalised to two decimals so storage never depends on input format. */
function normaliseAmount(value: number | string): string {
  const text = typeof value === 'number' ? value.toFixed(2) : value.trim();
  return /^\d{1,16}(\.\d{1,2})?$/.test(text) ? Number(text).toFixed(2) : text;
}

const amount = z
  .union([z.number(), z.string()])
  .transform(normaliseAmount)
  .refine((value) => /^\d{1,16}(\.\d{1,2})?$/.test(value), 'Amount must be a positive number.')
  .refine((value) => Number(value) >= 0, 'Amount cannot be negative.');

const positiveAmount = z
  .union([z.number(), z.string()])
  .transform(normaliseAmount)
  .refine((value) => /^\d{1,16}(\.\d{1,2})?$/.test(value), 'Amount must be a positive number.')
  .refine((value) => Number(value) > 0, 'Amount must be greater than zero.');

const percent = z
  .union([z.number(), z.string()])
  .transform(normaliseAmount)
  .refine((value) => /^\d{1,3}(\.\d{1,2})?$/.test(value), 'Use a percentage such as 12.5.')
  .refine((value) => Number(value) >= 0 && Number(value) <= 100, 'Percentage must be 0-100.');

const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Enter a full http(s) URL.');

const optionalDate = z.coerce.date().optional();

const optionalText = (max: number) => z.string().trim().max(max).optional();

/** Accepts only IANA timezone names the runtime actually knows. */
export function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const timezone = z
  .string()
  .trim()
  .max(64)
  .refine((value) => isValidTimezone(value), 'Use an IANA timezone such as Africa/Lagos.');

export const opportunityInputSchema = z
  .object({
    slug,
    title: z.string().trim().min(5).max(200),
    summary: z.string().trim().max(400).optional(),
    description: z.string().trim().max(20_000).optional(),
    fundingType: z.enum(fundingType.enumValues),
    fundingModel: z.enum(fundingModel.enumValues).optional(),
    categoryId: z.uuid().optional(),
    providerId: z.uuid().optional(),
    sourceId: z.uuid().optional(),
    currencyCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, 'Use a three-letter ISO currency code.')
      .optional(),
    amountMin: amount.optional(),
    amountMax: amount.optional(),
    amountFixed: positiveAmount.optional(),
    amountIsEstimate: z.boolean().default(false),
    fundingCertainty: z.enum(fundingCertainty.enumValues).default('unknown'),
    equityPercent: percent.optional(),
    loanInterestRatePercent: percent.optional(),
    loanRepaymentTerms: optionalText(2_000),
    disbursementSchedule: optionalText(2_000),
    programmeBudgetAmount: amount.optional(),
    programmeBudgetCurrencyCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, 'Use a three-letter ISO currency code.')
      .optional(),
    awardsAvailable: z.coerce.number().int().min(0).max(1_000_000).optional(),
    fundingDurationMonths: z.coerce.number().int().min(1).max(600).optional(),
    geographicScope: z.enum(geographicScope.enumValues).default('national'),
    countryCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, 'Use a two-letter ISO country code.')
      .optional(),
    regionCode: z.string().trim().max(64).optional(),
    applicantTypes: z.array(z.enum(applicantType.enumValues)).max(15).default([]),
    eligibilitySummary: z.string().trim().max(4_000).optional(),
    opensAt: optionalDate,
    closesAt: optionalDate,
    deadlineTimezone: timezone.optional(),
    officialUrl: httpUrl,
    dataConfidence: z.enum(dataConfidence.enumValues).default('unknown'),
  })
  .superRefine((value, ctx) => {
    const hasRange = Boolean(value.amountMin || value.amountMax);

    if ((hasRange || value.amountFixed) && !value.currencyCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['currencyCode'],
        message: 'A currency is required when an amount is provided.',
      });
    }

    if (value.amountFixed && hasRange) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountFixed'],
        message: 'Use either a fixed award amount or a range, not both.',
      });
    }

    if (value.amountMin && value.amountMax && Number(value.amountMax) < Number(value.amountMin)) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountMax'],
        message: 'Maximum amount must be greater than or equal to the minimum amount.',
      });
    }

    if (value.programmeBudgetAmount && !value.programmeBudgetCurrencyCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['programmeBudgetCurrencyCode'],
        message: 'Programme budget needs its own currency.',
      });
    }

    if (value.opensAt && value.closesAt && value.closesAt <= value.opensAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['closesAt'],
        message: 'Closing date must be after the opening date.',
      });
    }

    if (value.deadlineTimezone && !value.closesAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['deadlineTimezone'],
        message: 'A deadline timezone only applies when there is a closing date.',
      });
    }

    if (value.geographicScope === 'national' && !value.countryCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['countryCode'],
        message: 'A national opportunity needs a country.',
      });
    }

    if (value.geographicScope === 'regional' && !value.regionCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['regionCode'],
        message: 'A regional opportunity needs a region.',
      });
    }
  });

export type OpportunityInput = z.infer<typeof opportunityInputSchema>;

/**
 * Structured payloads are stored as JSONB and read by the matching engine, so
 * each eligibility kind accepts only the keys that engine understands.
 */
const STRUCTURED_KEYS = {
  applicant_type: ['applicantTypes'],
  geography: ['countryCodes', 'regionCodes'],
  business_stage: ['stages'],
  sector: ['sectors'],
  applicant_age: ['minAge', 'maxAge'],
  education: ['minimumLevel'],
  registration: ['registrationTypes'],
  organisation_age: ['minYears', 'maxYears'],
  operating_history: ['minYears'],
  revenue: ['minAmount', 'maxAmount', 'currencyCode'],
  co_funding: ['percentage'],
  matching_funds: ['percentage', 'currencyCode', 'minAmount'],
  project_requirement: ['themes'],
  required_document: ['documents'],
  certification: ['certifications'],
  exclusion: [],
  other: [],
} as const satisfies Record<(typeof eligibilityKind.enumValues)[number], readonly string[]>;

const structuredValueSchema = z
  .record(z.string().max(40), z.unknown())
  .superRefine((value, ctx) => {
    const entries = Object.entries(value);
    if (entries.length > 8) {
      ctx.addIssue({ code: 'custom', message: 'Structured values accept at most 8 keys.' });
      return;
    }
    for (const [key, entry] of entries) {
      if (Array.isArray(entry)) {
        if (entry.length > 50 || entry.some((item) => typeof item !== 'string')) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'Lists may only contain up to 50 text values.',
          });
        }
        continue;
      }
      if (typeof entry !== 'string' && typeof entry !== 'number') {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Structured values must be text, numbers or lists of text.',
        });
      }
    }
  });

export const eligibilityRequirementSchema = z
  .object({
    kind: z.enum(eligibilityKind.enumValues),
    label: z.string().trim().min(3, 'Describe the requirement in a few words.').max(200),
    description: z.string().trim().max(2_000).optional(),
    isMandatory: z.boolean().default(true),
    isExclusion: z.boolean().default(false),
    structured: structuredValueSchema.optional(),
    /** Ordering follows the editor when omitted; the service assigns array position. */
    sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.isExclusion && value.isMandatory) {
      ctx.addIssue({
        code: 'custom',
        path: ['isMandatory'],
        message: 'An exclusion rule cannot also be a mandatory requirement.',
      });
    }

    if (value.structured) {
      const allowed: readonly string[] = STRUCTURED_KEYS[value.kind];
      for (const key of Object.keys(value.structured)) {
        if (!allowed.includes(key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['structured', key],
            message: `"${key}" is not a recognised field for ${value.kind}.`,
          });
        }
      }
      for (const key of ['minAge', 'maxAge', 'minYears', 'maxYears', 'percentage']) {
        const entry = value.structured[key];
        if (entry !== undefined && Number.isNaN(Number(entry))) {
          ctx.addIssue({
            code: 'custom',
            path: ['structured', key],
            message: `${key} must be a number.`,
          });
        }
      }
    }

    if (value.kind === 'exclusion' && !value.isExclusion) {
      ctx.addIssue({
        code: 'custom',
        path: ['isExclusion'],
        message: 'An exclusion requirement must be marked as an exclusion.',
      });
    }
  });

export type EligibilityRequirementInput = z.infer<typeof eligibilityRequirementSchema>;

export const eligibilityRequirementsSchema = z.array(eligibilityRequirementSchema).max(50);

export type PublishCheckInput = {
  title: string;
  officialUrl: string;
  verificationStatus: string;
  lastVerifiedAt: Date | null;
  sourceId: string | null;
  /** Data-quality checks run only when the caller supplies the record's details. */
  summary?: string | null;
  applicantTypes?: readonly string[];
  eligibilityRequirementCount?: number;
  closesAt?: Date | null;
  currencyCode?: string | null;
  amountMin?: string | null;
  amountMax?: string | null;
  amountFixed?: string | null;
  /** When set and passed, the verification has lapsed and must be repeated. */
  revalidationDueAt?: Date | null;
  now?: Date;
};

/**
 * Publication gate. Mirrors the `opportunities_published_requires_verification`
 * database constraint and adds provenance and data-quality checks the database
 * cannot express. Missing information is reported, never assumed.
 */
/**
 * Publication checks only platform staff can clear, because CARAVAN staff own source
 * verification. A provider sees the rest and can act on them before submitting.
 */
const STAFF_ONLY_BLOCKERS = [
  'The opportunity must be verified before publication.',
  'Record when the source was last verified.',
  'The source verification is past its revalidation date; verify the record again.',
];

export function isStaffOnlyBlocker(blocker: string): boolean {
  return STAFF_ONLY_BLOCKERS.includes(blocker);
}

export function publishBlockers(input: PublishCheckInput): string[] {
  const blockers: string[] = [];

  if (input.title.trim().length < 5) {
    blockers.push('Title is too short to publish.');
  }

  if (!/^https?:\/\//i.test(input.officialUrl)) {
    blockers.push('An official http(s) application URL is required.');
  }

  if (input.verificationStatus !== 'verified') {
    blockers.push('The opportunity must be verified before publication.');
  }

  if (!input.lastVerifiedAt) {
    blockers.push('Record when the source was last verified.');
  }

  if (
    input.revalidationDueAt &&
    input.revalidationDueAt.getTime() <= (input.now ?? new Date()).getTime()
  ) {
    blockers.push(
      'The source verification is past its revalidation date; verify the record again.',
    );
  }

  if (!input.sourceId) {
    blockers.push('Every opportunity must reference a source for provenance.');
  }

  if (input.summary !== undefined) {
    if (!input.summary || input.summary.trim().length < 20) {
      blockers.push('Add a public summary of at least 20 characters.');
    }

    const applicantTypes = input.applicantTypes ?? [];
    const requirementCount = input.eligibilityRequirementCount ?? 0;
    if (applicantTypes.length === 0 && requirementCount === 0) {
      blockers.push('State who is eligible: add applicant types or eligibility requirements.');
    }

    const now = input.now ?? new Date();
    if (input.closesAt && input.closesAt.getTime() <= now.getTime()) {
      blockers.push('The deadline has passed; extend it or withdraw the opportunity.');
    }

    const hasAmount = Boolean(input.amountMin || input.amountMax || input.amountFixed);
    if (hasAmount && !input.currencyCode) {
      blockers.push('A currency is required when an amount is recorded.');
    }

    if (input.amountFixed && (input.amountMin || input.amountMax)) {
      blockers.push('Use either a fixed award amount or a range, not both.');
    }
  }

  return blockers;
}
