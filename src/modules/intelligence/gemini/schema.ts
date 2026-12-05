import { z } from "zod";

/**
 * The contract Gemini must satisfy.
 *
 * Every field is a claim *plus* the verbatim sentence that supports it and a
 * statement of how strongly the page supports it. A claim without a locatable
 * quote is discarded by `verifyClaims`, so the schema alone cannot let a
 * hallucinated amount or deadline through.
 *
 * `basis` is the model's own account of the evidence, and it is checked against
 * the text rather than believed:
 *
 * - `explicit`  — the sentence states the value directly.
 * - `ambiguous` — the page says something that may be the value, and a reviewer
 *                 must decide (for example two different figures).
 * - `inferred`  — the value follows from the page but is not stated.
 *
 * Only `explicit` with a located quote counts as evidence-verified. The others
 * are stored for a reviewer with their label intact.
 */

export const CLAIM_BASES = ["explicit", "ambiguous", "inferred"] as const;
export type ClaimBasis = (typeof CLAIM_BASES)[number];

export const claimSchema = z.object({
  value: z.string().trim().max(500).nullable(),
  evidenceQuote: z.string().trim().max(800).nullable(),
  basis: z.enum(CLAIM_BASES).default("explicit"),
  /** The model's own confidence, 0–10,000 basis points. Never used to verify. */
  confidenceBasisPoints: z.number().int().min(0).max(10_000).nullable().default(null),
});
export type Claim = z.infer<typeof claimSchema>;

const claimListSchema = z.array(claimSchema).max(8);

export const duplicateSuggestionSchema = z.object({
  title: z.string().trim().min(3).max(300),
  evidenceQuote: z.string().trim().max(800),
});
export type DuplicateSuggestion = z.infer<typeof duplicateSuggestionSchema>;

export const opportunityAnalysisSchema = z.object({
  isOpportunity: z.boolean(),
  title: claimSchema,
  funder: claimSchema,
  instrument: claimSchema,
  amountText: claimSchema,
  currency: claimSchema,
  openingDate: claimSchema,
  closingDate: claimSchema,
  countries: claimListSchema,
  applicantTypes: claimListSchema,
  sectors: claimListSchema,
  eligibility: claimSchema,
  applicationUrl: claimSchema,
  applicationInstructions: claimSchema,
  missingInformation: z.array(z.string().trim().max(200)).max(12),
  contradictions: z.array(z.string().trim().max(300)).max(12),
  duplicateSuggestions: z.array(duplicateSuggestionSchema).max(5).default([]),
});
export type OpportunityAnalysis = z.infer<typeof opportunityAnalysisSchema>;

/** A listing page: which programmes does it link to? */
export const listingAnalysisSchema = z.object({
  programmes: z
    .array(
      z.object({
        name: claimSchema,
        url: claimSchema,
      }),
    )
    .max(20),
  missingInformation: z.array(z.string().trim().max(200)).max(12).default([]),
  contradictions: z.array(z.string().trim().max(300)).max(12).default([]),
});
export type ListingAnalysis = z.infer<typeof listingAnalysisSchema>;

export const CLAIM_FIELDS = [
  "title",
  "funder",
  "instrument",
  "amountText",
  "currency",
  "openingDate",
  "closingDate",
  "eligibility",
  "applicationUrl",
  "applicationInstructions",
] as const;

export const CLAIM_LIST_FIELDS = ["countries", "applicantTypes", "sectors"] as const;

export type ClaimField =
  (typeof CLAIM_FIELDS)[number] | (typeof CLAIM_LIST_FIELDS)[number];

/** Strips a ```json fence and parses. Returns null rather than throwing. */
export function parseAnalysisJson(raw: string): unknown | null {
  const trimmed = raw.trim();
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(withoutFence.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}
