import { z } from 'zod';
import type { AppDatabase } from '@/server/db/types';
import { salesEnquiries } from '@/server/db/schema';
import { recordAuditEvent } from '@/modules/audit/audit';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';

/**
 * Contact Sales enquiries.
 *
 * A public form that stores a request for a quote. Nothing is sent, priced or
 * promised automatically: the row exists so a person can follow it up, and the
 * interface says exactly that.
 */
const enquirySchema = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(320),
  organisationName: z.string().trim().max(200).optional(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter country code.')
    .optional(),
  organisationType: z.string().trim().max(80).optional(),
  planInterest: z.string().trim().max(40).default('custom'),
  seats: z.coerce.number().int().min(1).max(100_000).optional(),
  message: z.string().trim().max(2_000).optional(),
});

export type SalesEnquiryInput = z.input<typeof enquirySchema>;

export type SalesEnquiryOutcome =
  | { ok: true; id: string }
  | { ok: false; code: 'validation'; message: string; fieldErrors: Record<string, string[]> }
  | { ok: false; code: 'rate_limited'; message: string }
  | { ok: false; code: 'unavailable'; message: string };

function emptyToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

export async function submitSalesEnquiry(
  db: AppDatabase,
  input: {
    raw: Record<string, unknown>;
    userId?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<SalesEnquiryOutcome> {
  const now = input.now ?? new Date();

  const parsed = enquirySchema.safeParse({
    name: input.raw.name,
    email: input.raw.email,
    organisationName: emptyToUndefined(input.raw.organisationName),
    countryCode: emptyToUndefined(input.raw.countryCode),
    organisationType: emptyToUndefined(input.raw.organisationType),
    planInterest: emptyToUndefined(input.raw.planInterest) ?? 'custom',
    seats: emptyToUndefined(input.raw.seats),
    message: emptyToUndefined(input.raw.message),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors,
    };
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.salesEnquiry, input.ipHash ?? 'unknown', {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const value = parsed.data;
  const [row] = await db
    .insert(salesEnquiries)
    .values({
      name: value.name,
      email: value.email,
      organisationName: value.organisationName ?? null,
      countryCode: value.countryCode ?? null,
      organisationType: value.organisationType ?? null,
      planInterest: value.planInterest,
      seats: value.seats ?? null,
      message: value.message ?? null,
      source: 'pricing',
      createdByUserId: input.userId ?? null,
      ipHash: input.ipHash ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: salesEnquiries.id });

  if (!row) return { ok: false, code: 'unavailable', message: 'The enquiry could not be saved.' };

  await recordAuditEvent(db, {
    actorType: input.userId ? 'user' : 'system',
    actorUserId: input.userId ?? null,
    action: 'sales.enquiry.created',
    entityType: 'sales_enquiry',
    entityId: row.id,
    metadata: { planInterest: value.planInterest, source: 'pricing' },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, id: row.id };
}
