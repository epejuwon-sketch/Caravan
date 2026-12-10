import { z } from 'zod';
import { applicantType, fundingType, geographicScope } from '@/server/db/schema/enums';

const slug = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens.');

const amount = z
  .union([z.number(), z.string()])
  .transform((value) => (typeof value === 'number' ? value.toFixed(2) : value.trim()))
  .refine((value) => /^\d{1,16}(\.\d{1,2})?$/.test(value), 'Amount must be a positive number.')
  .refine((value) => Number(value) >= 0, 'Amount cannot be negative.');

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

export const opportunityInputSchema = z
  .object({
    slug,
    title: z.string().trim().min(5).max(200),
    summary: z.string().trim().max(400).optional(),
    description: z.string().trim().max(20_000).optional(),
    fundingType: z.enum(fundingType.enumValues),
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
    amountIsEstimate: z.boolean().default(false),
    geographicScope: z.enum(geographicScope.enumValues).default('national'),
    countryCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, 'Use a two-letter ISO country code.')
      .optional(),
    regionCode: z.string().trim().max(64).optional(),
    applicantTypes: z.array(z.enum(applicantType.enumValues)).max(10).default([]),
    eligibilitySummary: z.string().trim().max(4_000).optional(),
    opensAt: optionalDate,
    closesAt: optionalDate,
    officialUrl: httpUrl,
  })
  .superRefine((value, ctx) => {
    if ((value.amountMin || value.amountMax) && !value.currencyCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['currencyCode'],
        message: 'A currency is required when an amount is provided.',
      });
    }

    if (value.amountMin && value.amountMax && Number(value.amountMax) < Number(value.amountMin)) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountMax'],
        message: 'Maximum amount must be greater than or equal to the minimum amount.',
      });
    }

    if (value.opensAt && value.closesAt && value.closesAt <= value.opensAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['closesAt'],
        message: 'Closing date must be after the opening date.',
      });
    }

    if (value.geographicScope === 'national' && !value.countryCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['countryCode'],
        message: 'A national opportunity needs a country.',
      });
    }
  });

export type OpportunityInput = z.infer<typeof opportunityInputSchema>;

export type PublishCheckInput = {
  title: string;
  officialUrl: string;
  verificationStatus: string;
  lastVerifiedAt: Date | null;
  sourceId: string | null;
};

/**
 * Publication gate. Mirrors the `opportunities_published_requires_verification`
 * database constraint and adds provenance checks the database cannot express.
 */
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

  if (!input.sourceId) {
    blockers.push('Every opportunity must reference a source for provenance.');
  }

  return blockers;
}
