import { z } from 'zod';
import { sourceAccessMethod, sourceKind } from '@/server/db/schema/enums';
import { validateSourceUrl } from '@/modules/ingestion/url-safety';

/** A `<select>` posts `''` for "not set", which must read as absent, not invalid. */
const optionalUuid = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value))
  .pipe(z.uuid().optional());

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === '' ? undefined : value));

const sourceUrl = z
  .string()
  .trim()
  .min(10)
  .max(2_000)
  .superRefine((value, ctx) => {
    const result = validateSourceUrl(value);
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: result.reason });
    }
  })
  .transform((value) => value);

export const sourceInputSchema = z.object({
  name: z.string().trim().min(3, 'Give the source a name.').max(160),
  providerId: optionalUuid,
  kind: z.enum(sourceKind.enumValues),
  url: sourceUrl,
  description: optionalText(2_000),
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter ISO country code.')
    .optional(),
  accessMethod: z.enum(sourceAccessMethod.enumValues).default('manual'),
  isActive: z.boolean().default(true),
  minIntervalMinutes: z.coerce.number().int().min(5).max(10_080).default(60),
  isOfficial: z.boolean().default(false),
});

export type SourceInput = z.infer<typeof sourceInputSchema>;

export const sourceVerificationSchema = z.object({
  method: z.enum(['manual_review', 'document_check', 'provider_confirmation', 'automated_check']),
  evidenceUrl: z
    .string()
    .trim()
    .max(2_000)
    .optional()
    .transform((value) => (value === '' ? undefined : value))
    .refine((value) => value === undefined || /^https?:\/\//i.test(value), {
      message: 'Evidence must be an http(s) URL.',
    }),
  notes: z
    .string()
    .trim()
    .max(1_000)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
});

export const candidateReviewSchema = z.object({
  title: z.string().trim().min(3).max(300),
  providerId: optionalUuid,
  categoryId: optionalUuid,
  fundingType: z.enum([
    'grant',
    'loan',
    'equity',
    'venture_capital',
    'angel_investment',
    'prize',
    'procurement',
    'government_procurement',
    'corporate_procurement',
    'scholarship',
    'fellowship',
    'accelerator',
    'research',
    'guarantee',
    'subsidy',
    'technical_assistance',
    'other',
  ]),
  summary: z
    .string()
    .trim()
    .max(400)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  currencyCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/, 'Use a three-letter ISO currency code.')
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  amountFixed: z
    .string()
    .trim()
    .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use a plain number such as 5000000 or 5000000.00.')
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  closesAt: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  deadlineTimezone: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  officialUrl: sourceUrl,
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter ISO country code.')
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  notes: z
    .string()
    .trim()
    .max(1_000)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
});

export type CandidateReviewInput = z.infer<typeof candidateReviewSchema>;
