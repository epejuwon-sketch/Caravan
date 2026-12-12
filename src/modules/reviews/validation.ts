import { z } from 'zod';
import { REVIEW_RECOMMENDATIONS, REVIEW_STATES } from './state';

const uuid = z.uuid('That identifier is not valid.');

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length > 0 ? value : null))
    .optional()
    .default(null);

export const reviewStateSchema = z.enum(REVIEW_STATES);
export const reviewRecommendationSchema = z.enum(REVIEW_RECOMMENDATIONS);

export const criterionInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Give the criterion a title.')
    .max(160, 'Keep the title under 160 characters.'),
  description: optionalText(600, 'The description'),
  isRequired: z.enum(['true', 'false']).default('true'),
  // A weight is a relative importance, not a probability. The range is enforced
  // here and by a database check so a client cannot invent a weight of 0.
  weight: z.coerce
    .number()
    .int('Use a whole number for the weight.')
    .min(1, 'The weight must be between 1 and 5.')
    .max(5, 'The weight must be between 1 and 5.'),
});

export const criterionUpdateSchema = criterionInputSchema.extend({ criterionId: uuid });

export const assignReviewerSchema = z.object({
  reviewerUserId: uuid,
});

export const assessmentSchema = z.object({
  criterionId: uuid,
  verdict: z.enum(['meets', 'partially_meets', 'does_not_meet', 'unable_to_assess']),
  note: optionalText(2000, 'The note'),
});

export const internalNoteSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Write the note.')
    .max(4000, 'Keep the note under 4000 characters.'),
});

export const informationRequestSchema = internalNoteSchema;

export const informationResponseSchema = internalNoteSchema.extend({
  parentId: uuid,
});

export const completeReviewSchema = z.object({
  recommendation: reviewRecommendationSchema,
  summary: optionalText(4000, 'The summary'),
});

export const reviewerNoteSchema = z.object({
  note: optionalText(2000, 'Your note'),
});

export type CriterionInput = z.infer<typeof criterionInputSchema>;
