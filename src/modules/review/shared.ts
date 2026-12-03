import "server-only";

import { createHash } from "node:crypto";

import { AppError } from "@/lib/errors";
import type { OpportunityEvidence } from "@/modules/database/schema";

/** Days after which a source check is considered due, then overdue. */
export const FRESHNESS_DUE_DAYS = 30;
export const FRESHNESS_OVERDUE_DAYS = 60;

export function requireReason(reason: string, minimum = 5): string {
  const trimmed = reason.trim();
  if (trimmed.length < minimum) {
    throw new AppError(`A reason of at least ${minimum} characters is required.`, {
      code: "BAD_REQUEST",
    });
  }
  return trimmed;
}

/** Stable fingerprint of a claim, so a decision can be tied to its version. */
export function evidenceVersion(evidence: OpportunityEvidence): string {
  return createHash("sha256")
    .update(
      [
        evidence.claim,
        evidence.valueText ?? "",
        evidence.excerpt ?? "",
        evidence.sourceId,
      ].join("\u0000"),
    )
    .digest("hex");
}

/**
 * A URL on its own is not evidence that the source says anything. Acceptance
 * needs prose or a value that is not just a link.
 */
export function isMeaningfulEvidence(evidence: OpportunityEvidence): boolean {
  const text = `${evidence.excerpt ?? ""} ${evidence.valueText ?? ""}`.trim();
  if (text.length < 12) return false;
  const withoutUrls = text.replace(/https?:\/\/\S+/gi, "").trim();
  return withoutUrls.length >= 8;
}

export type FreshnessState =
  "fresh" | "due" | "overdue" | "unavailable" | "material_change" | "requires_review";

export function freshnessOf(input: {
  lastCheckedAt: Date | null;
  sourceStatus: string;
  hasOpenMaterialChange: boolean;
  hasOpenRecheck: boolean;
  now?: Date;
}): FreshnessState {
  if (input.hasOpenMaterialChange) return "material_change";
  if (input.hasOpenRecheck) return "requires_review";
  if (input.sourceStatus === "unreachable") return "unavailable";
  if (!input.lastCheckedAt) return "overdue";

  const now = input.now ?? new Date();
  const days = (now.getTime() - input.lastCheckedAt.getTime()) / 86_400_000;
  if (days <= FRESHNESS_DUE_DAYS) return "fresh";
  if (days <= FRESHNESS_OVERDUE_DAYS) return "due";
  return "overdue";
}

export function isPublishablyFresh(state: FreshnessState): boolean {
  return state === "fresh" || state === "due";
}
