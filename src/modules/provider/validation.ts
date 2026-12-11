import { z } from 'zod';

const uuid = z.uuid('That identifier is not valid.');

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length > 0 ? value : null))
    .optional()
    .default(null);

export const providerTypeSchema = z.enum([
  'government',
  'foundation',
  'bank',
  'development_finance_institution',
  'investor',
  'university',
  'corporate',
  'multilateral',
  'ngo',
  'intermediary',
  'other',
]);

export const providerVerificationSchema = z.object({
  evidenceReference: z
    .string()
    .trim()
    .min(10, 'Give at least 10 characters, for example a registration number.')
    .max(2000, 'Keep the evidence reference under 2000 characters.'),
  websiteUrl: optionalText(300, 'The website address'),
  description: optionalText(1000, 'The description'),
  providerType: providerTypeSchema.optional(),
});

export const providerDecisionSchema = z.object({
  applicationId: uuid,
  decision: z.enum([
    'received',
    'under_review',
    'information_requested',
    'shortlisted',
    'awarded',
    'rejected',
    'withdrawn',
  ]),
  explanation: optionalText(4000, 'The explanation'),
  release: z.enum(['true', 'false']).default('false'),
});

export const providerMessageSchema = z.object({
  applicationId: uuid,
  body: z
    .string()
    .trim()
    .min(1, 'Write a message.')
    .max(4000, 'Keep the message under 4000 characters.'),
});

export const providerInformationRequestSchema = z.object({
  applicationId: uuid,
  body: z
    .string()
    .trim()
    .min(5, 'Describe what you need in at least 5 characters.')
    .max(4000, 'Keep the request under 4000 characters.'),
});

export const providerInformationResponseSchema = z.object({
  applicationId: uuid,
  parentId: uuid,
  body: z
    .string()
    .trim()
    .min(1, 'Write a reply.')
    .max(4000, 'Keep the reply under 4000 characters.'),
});

export const providerWithdrawalSchema = z.object({
  opportunityId: uuid,
  reason: z
    .string()
    .trim()
    .min(5, 'Give a short reason for the withdrawal.')
    .max(500, 'Keep the reason under 500 characters.'),
});

export const providerReviewerSchema = z.object({
  applicationId: uuid,
  reviewerUserId: uuid,
});

export const partnerGrantSchema = z.object({
  organisationId: uuid,
  granteeOrganisationId: uuid,
  scope: z.enum(['opportunity', 'application']),
  targetId: uuid,
  note: optionalText(2000, 'The note'),
  expiresAt: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value && value.length > 0 ? new Date(value) : null))
    .refine((value) => value === null || !Number.isNaN(value.getTime()), 'Use a valid date.'),
});

export const providerDraftSchema = z.object({
  applicationId: uuid,
  intent: z.string().trim().max(500).optional(),
});
