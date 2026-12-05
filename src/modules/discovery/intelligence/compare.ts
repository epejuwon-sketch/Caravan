import type { AnalysisOutcome } from "@/modules/intelligence/gemini/analyse";

import type { ExtractedOpportunity } from "../extraction/extract";
import { isFound } from "../extraction/extract";

/**
 * Compares an AI suggestion with the deterministic extraction.
 *
 * The model is advisory. This function never merges a suggestion into an
 * extraction: it reports where the two agree, where they contradict, and where
 * the model offered a value the page does not support (already dropped by
 * `verifyClaims`). A reviewer reads the comparison; nothing here can publish.
 */

export interface ComparisonEntry {
  readonly field: string;
  readonly deterministic: string | null;
  readonly suggested: string;
}

export interface ComparisonResult {
  readonly agreements: readonly ComparisonEntry[];
  readonly conflicts: readonly ComparisonEntry[];
  /** Claims the verifier dropped, and fields the model raised that extraction did not. */
  readonly unsupported: readonly { readonly field: string; readonly reason: string }[];
  /** True when no suggestion contradicts the deterministic extraction. */
  readonly consistent: boolean;
}

function deterministicValue(
  field: string,
  extraction: ExtractedOpportunity,
): string | null {
  switch (field) {
    case "title":
      return isFound(extraction.title) ? extraction.title.value : null;
    case "funder":
      return isFound(extraction.providerName) ? extraction.providerName.value : null;
    case "instrument":
      return extraction.funding.instrument.instrument;
    case "amountText":
      return isFound(extraction.funding.fixedMinor)
        ? String(extraction.funding.fixedMinor.value)
        : isFound(extraction.funding.maxMinor)
          ? String(extraction.funding.maxMinor.value)
          : null;
    case "currency":
      return isFound(extraction.funding.currencyCode)
        ? extraction.funding.currencyCode.value
        : null;
    case "openingDate":
      return isFound(extraction.opensAt) ? extraction.opensAt.value : null;
    case "closingDate":
      return isFound(extraction.deadline) ? extraction.deadline.value : null;
    case "applicationUrl":
      return isFound(extraction.applicationUrl) ? extraction.applicationUrl.value : null;
    default:
      return null;
  }
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** True when the two statements describe the same value in different words. */
function agrees(field: string, deterministic: string, suggested: string): boolean {
  if (field === "amountText" || field === "currency") {
    return normalise(deterministic) === normalise(suggested);
  }
  const a = normalise(deterministic);
  const b = normalise(suggested);
  return a.includes(b) || b.includes(a);
}

export function compareSuggestions(
  outcome: AnalysisOutcome,
  extraction: ExtractedOpportunity,
): ComparisonResult {
  const agreements: ComparisonEntry[] = [];
  const conflicts: ComparisonEntry[] = [];
  const unsupported: { field: string; reason: string }[] = [];

  for (const claim of outcome.claims) {
    const base = claim.field.replace(/\[\d+\]$/, "");
    const deterministic = deterministicValue(base, extraction);
    if (deterministic === null) {
      unsupported.push({ field: claim.field, reason: "no_deterministic_value" });
      continue;
    }
    const entry = { field: claim.field, deterministic, suggested: claim.value };
    if (agrees(base, deterministic, claim.value)) agreements.push(entry);
    else conflicts.push(entry);
  }

  for (const dropped of outcome.dropped) {
    unsupported.push({ field: dropped.field, reason: dropped.reason });
  }

  return {
    agreements,
    conflicts,
    unsupported,
    consistent: conflicts.length === 0,
  };
}
