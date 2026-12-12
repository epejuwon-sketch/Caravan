import { z } from 'zod';
import { APPLICATION_STATUSES } from './status';
import { DOCUMENT_CATEGORIES } from './labels';
import { wallClockToUtc } from '@/lib/datetime';

const uuid = z.uuid('That identifier is not valid.');
const slug = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'That opportunity link is not valid.')
  .max(200);

export const applicationStatusSchema = z.enum(APPLICATION_STATUSES);

export const createApplicationSchema = z.object({
  opportunitySlug: slug,
  organisationId: uuid.optional(),
});

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length > 0 ? value : null))
    .optional()
    .default(null);

export const applicationNotesSchema = z.object({
  notes: optionalText(5000, 'Notes'),
});

export const applicantTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Give the task a title.')
    .max(200, 'Keep the title under 200 characters.'),
  detail: optionalText(600, 'The detail'),
});

export const checklistItemSchema = z.object({
  itemId: uuid,
  isDone: z.enum(['true', 'false']),
  response: optionalText(5000, 'Your response'),
});

/**
 * Submission evidence is the applicant's own record. CARAVAN has no submission
 * integration, so this is the only thing that can justify a "submitted" status.
 */
export const submissionEvidenceSchema = z.object({
  submittedOn: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the date you submitted, as YYYY-MM-DD.'),
  reference: z
    .string()
    .trim()
    .min(3, 'Record the reference the provider gave you (at least 3 characters).')
    .max(200, 'Keep the reference under 200 characters.'),
});

export function parseSubmissionDate(value: string, now: Date): Date | null {
  const parsed = wallClockToUtc(value, 'UTC');
  if (!parsed) return null;
  // A future date would let an applicant claim a submission that has not happened.
  if (parsed.getTime() > now.getTime() + 24 * 60 * 60 * 1000) return null;
  return parsed;
}

export const documentUploadSchema = z.object({
  category: z.enum(DOCUMENT_CATEGORIES),
  description: optionalText(600, 'The description'),
  applicationId: uuid.optional(),
  supersedesId: uuid.optional(),
});

export const documentUpdateSchema = z.object({
  documentId: uuid,
  category: z.enum(DOCUMENT_CATEGORIES),
  description: optionalText(600, 'The description'),
});

export const documentActionSchema = z.object({
  documentId: uuid,
});

export const applicationIdSchema = z.object({ applicationId: uuid });
