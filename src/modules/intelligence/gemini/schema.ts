import { z } from "zod";

/**
 * The contract Gemini must satisfy.
 *
 * Every field is a claim *plus* the verbatim sentence that supports it. A claim
 * without a locatable quote is discarded by `verifyClaims`, so the schema alone
 * cannot let a hallucinated amount or deadline through.
 */

export const claimSchema = z.object({
  value: z.string().trim().max(500).nullable(),
  evidenceQuote: z.string().trim().max(800).nullable(),
});
export type Claim = z.infer<typeof claimSchema>;

const claimListSchema = z.array(claimSchema).max(8);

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
});
export type OpportunityAnalysis = z.infer<typeof opportunityAnalysisSchema>;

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
