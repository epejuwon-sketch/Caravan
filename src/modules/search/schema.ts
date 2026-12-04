import { z } from "zod";

import { financialInstrument, opportunityType } from "@/modules/database/schema";

const trimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value.length === 0 ? undefined : value))
    .optional();

const money = z.coerce.number().int().min(0).max(1_000_000_000_000_000);

export const searchSort = z.enum(["relevance", "newest", "closing_soon"]);
export type SearchSort = z.infer<typeof searchSort>;

/**
 * Public catalogue query. Every field is optional, so an empty query is a valid
 * request for the newest published records rather than an error.
 */
export const opportunitySearchSchema = z.object({
  q: trimmed(120),
  category: z.enum(opportunityType.enumValues).optional(),
  instrument: z.enum(financialInstrument.enumValues).optional(),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Use a two-letter country code.")
    .optional(),
  state: z.uuid().optional(),
  applicantType: z
    .string()
    .trim()
    .max(40)
    .regex(/^[a-z][a-z0-9-]*$/)
    .optional(),
  sector: z
    .string()
    .trim()
    .max(40)
    .regex(/^[a-z][a-z0-9-]*$/)
    .optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter currency code.")
    .optional(),
  minAmount: money.optional(),
  maxAmount: money.optional(),
  closingAfter: z.coerce.date().optional(),
  sort: searchSort.optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export type OpportunitySearchInput = z.infer<typeof opportunitySearchSchema>;

/** Parses URL search params into a validated query, rejecting unknown keys. */
export function parseSearchParams(params: URLSearchParams): OpportunitySearchInput {
  const raw: Record<string, string> = {};
  for (const key of Object.keys(opportunitySearchSchema.shape)) {
    const value = params.get(key);
    if (value !== null && value !== "") raw[key] = value;
  }
  return opportunitySearchSchema.parse(raw);
}
