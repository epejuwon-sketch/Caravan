import { z } from 'zod';
import { organisationType } from '@/server/db/schema/enums';

const optionalUrl = z
  .string()
  .trim()
  .max(2048)
  .optional()
  .transform((value) => (value ? value : undefined))
  .refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Enter a full http(s) URL.');

export const organisationInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter the organisation name.')
    .max(160, 'Use 160 characters or fewer.'),
  type: z.enum(organisationType.enumValues, { message: 'Choose an organisation type.' }),
  countryCode: z
    .string()
    .trim()
    .length(2, 'Choose a country.')
    .transform((value) => value.toUpperCase()),
  description: z
    .string()
    .trim()
    .max(2000, 'Use 2000 characters or fewer.')
    .optional()
    .transform((value) => (value ? value : undefined)),
  websiteUrl: optionalUrl,
  registrationNumber: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((value) => (value ? value : undefined)),
});

export type OrganisationInput = z.infer<typeof organisationInputSchema>;

/** Stable, readable slugs; the caller resolves collisions. */
export function slugifyOrganisationName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');

  return slug.length >= 3 ? slug : `organisation-${Math.random().toString(36).slice(2, 8)}`;
}

export const invitationInputSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3, 'Enter an email address.')
    .max(254)
    .pipe(z.email('Enter a valid email address.'))
    .transform((value) => value.toLowerCase()),
  role: z.enum(['admin', 'reviewer', 'member'], { message: 'Choose a role.' }),
});
