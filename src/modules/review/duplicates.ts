import "server-only";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import * as repo from "@/modules/database/repositories/review";
import type { DuplicateDecision } from "@/modules/database/schema";
import { requireReviewer } from "./authorisation";
import { requireReason } from "./shared";

const INTERNAL = systemContext("admin_console");

export interface ResolveDuplicateInput {
  readonly matchId: string;
  readonly decision: DuplicateDecision;
  readonly canonicalOpportunityId?: string | null;
  readonly reason: string;
  readonly notes?: string | null;
}

/**
 * Resolves a duplicate match. Confirming a duplicate never deletes anything:
 * the losing record is archived with a `merged_into` mapping, keeps its sources
 * and evidence, and cannot be published while merged.
 */
export async function resolveDuplicate(
  db: Database,
  actor: Actor,
  input: ResolveDuplicateInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_duplicate.resolve");
  const reason = requireReason(input.reason);

  const match = await repo.findMatchById(db, INTERNAL, input.matchId);
  if (!match) throw new AppError("Duplicate match not found.", { code: "NOT_FOUND" });
  if (match.status !== "pending_review" && match.status !== "unresolved") {
    throw new AppError("This duplicate match has already been resolved.", {
      code: "CONFLICT",
    });
  }

  const candidate = await repo.findCandidateById(db, INTERNAL, match.candidateId);
  if (!candidate) throw new AppError("Candidate not found.", { code: "NOT_FOUND" });

  let canonicalOpportunityId = input.canonicalOpportunityId ?? null;
  let mergeFromOpportunityId: string | null = null;

  if (input.decision === "confirmed_duplicate") {
    canonicalOpportunityId = canonicalOpportunityId ?? match.matchedOpportunityId ?? null;
    if (!canonicalOpportunityId) {
      throw new AppError(
        "Choose the record that should survive before confirming a duplicate.",
        { code: "BAD_REQUEST" },
      );
    }
    if (candidate.opportunityId && candidate.opportunityId !== canonicalOpportunityId) {
      mergeFromOpportunityId = candidate.opportunityId;
    }
  }

  const resolution = await repo.recordDuplicateResolution(db, INTERNAL, {
    matchId: match.id,
    reviewerUserId: reviewer.userId,
    decision: input.decision,
    canonicalOpportunityId,
    candidateId: candidate.id,
    mergeFromOpportunityId,
    reason,
    notes: input.notes ?? null,
    audit: {
      eventType: `duplicate.${input.decision}`,
      entityType: "opportunity",
      entityId: canonicalOpportunityId ?? candidate.opportunityId ?? null,
      entityRef: candidate.originalUrl,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: {
        matchId: match.id,
        candidateId: candidate.id,
        mergedOpportunityId: mergeFromOpportunityId,
      },
    },
  });

  return { resolution, mergedOpportunityId: mergeFromOpportunityId };
}
