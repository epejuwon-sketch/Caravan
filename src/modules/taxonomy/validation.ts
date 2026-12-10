import { z } from 'zod';

const slug = z
  .string()
  .trim()
  .min(3)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens.');

export const categoryInputSchema = z.object({
  slug,
  name: z.string().trim().min(2, 'Give the category a name.').max(120),
  description: z.string().trim().max(1_000).optional(),
  parentId: z.uuid().optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
});

export type CategoryInput = z.infer<typeof categoryInputSchema>;

export const fundingTypeDefinitionInputSchema = z.object({
  label: z.string().trim().min(2, 'Give the funding type a label.').max(120),
  description: z.string().trim().max(1_000).optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
});

export type FundingTypeDefinitionInput = z.infer<typeof fundingTypeDefinitionInputSchema>;
