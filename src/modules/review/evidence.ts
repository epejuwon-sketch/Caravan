import "server-only";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import * as repo from "@/modules/database/repositories/review";
import type {
  ClaimConflictResolution,
  EvidenceDecision,
} from "@/modules/database/schema";
import { requireReviewer } from "./authorisation";
import { evidenceVersion, isMeaningfulEvidence, requireReason } from "./shared";

const INTERNAL = systemContext("admin_console");

export interface EvidenceDecisionInput {
  readonly evidenceId: string;
  readonly decision: EvidenceDecision;
  readonly reason: string;
  readonly notes?: string | null;
}

/**
 * Records a claim-level decision. The reviewer comes from the session; the
 * evidence is locked while it is read so two decisions cannot race.
 */
export async function decideEvidence(
  db: Database,
  actor: Actor,
  input: EvidenceDecisionInput,
) {
  const permission =
    input.decision === "accept" ? "review_evidence.accept" : "review_evidence.reject";
  const reviewer = await requireReviewer(db, actor, permission);
  const reason = requireReason(input.reason);

  const evidence = await repo.findEvidenceById(db, INTERNAL, input.evidenceId);
  if (!evidence) throw new AppError("Evidence not found.", { code: "NOT_FOUND" });

  if (input.decision === "accept" && !isMeaningfulEvidence(evidence)) {
    throw new AppError(
      "A link or a single word is not evidence. Capture the source text that supports the claim.",
      { code: "BAD_REQUEST" },
    );
  }

  const result = await repo.applyEvidenceDecision(db, INTERNAL, {
    evidenceId: evidence.id,
    reviewerUserId: reviewer.userId,
    decision: input.decision,
    reason,
    notes: input.notes ?? null,
    evidenceVersion: evidenceVersion(evidence),
    audit: {
      eventType: `evidence.${input.decision}`,
      entityType: "opportunity",
      entityId: evidence.opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { evidenceId: evidence.id, claim: evidence.claim },
    },
  });

  return result;
}

/**
 * Scans an opportunity's claims for contradictory values and records a conflict
 * per pair. Detection never chooses a winner: a reviewer resolves it.
 */
export async function detectConflicts(
  db: Database,
  actor: Actor,
  opportunityId: string,
): Promise<{ created: number }> {
  const reviewer = await requireReviewer(db, actor, "review_candidate.inspect");
  const evidence = await repo.listEvidenceForOpportunity(db, INTERNAL, opportunityId);

  const byClaim = new Map<string, typeof evidence>();
  for (const row of evidence) {
    if (row.status === "rejected" || row.status === "superseded") continue;
    const list = byClaim.get(row.claim) ?? [];
    list.push(row);
    byClaim.set(row.claim, list);
  }

  const normalize = (row: (typeof evidence)[number]) =>
    `${row.valueText ?? ""} ${row.excerpt ?? ""}`
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

  let created = 0;
  for (const [claim, rows] of byClaim) {
    if (rows.length < 2) continue;
    for (let a = 0; a < rows.length; a += 1) {
      for (let b = a + 1; b < rows.length; b += 1) {
        const left = rows[a];
        const right = rows[b];
        if (!left || !right) continue;
        if (normalize(left) === normalize(right)) continue;
        const conflict = await repo.createClaimConflict(db, INTERNAL, {
          opportunityId,
          claim,
          evidenceAId: left.id,
          evidenceBId: right.id,
        });
        if (conflict) created += 1;
      }
    }
  }

  if (created > 0) {
    await repo.createTaskIfAbsent(db, INTERNAL, {
      taskType: "conflict",
      subjectType: "opportunity",
      subjectId: opportunityId,
      priority: 1,
      reason: `${created} contradictory claim pair(s) need a decision.`,
      createdByUserId: reviewer.userId,
    });
    await recordAuditEvent(db, {
      eventType: "opportunity.conflicts_detected",
      entityType: "opportunity",
      entityId: opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { created },
    });
  }

  return { created };
}

export async function resolveConflict(
  db: Database,
  actor: Actor,
  input: {
    conflictId: string;
    resolution: ClaimConflictResolution;
    note: string;
  },
) {
  const reviewer = await requireReviewer(db, actor, "review_evidence.accept");
  const note = requireReason(input.note);

  const conflict = await repo.findConflictById(db, INTERNAL, input.conflictId);
  if (!conflict) throw new AppError("Conflict not found.", { code: "NOT_FOUND" });

  const resolved = await repo.resolveClaimConflict(db, INTERNAL, {
    conflictId: conflict.id,
    resolution: input.resolution,
    note,
    resolvedByUserId: reviewer.userId,
    audit: {
      eventType: "opportunity.conflict_resolved",
      entityType: "opportunity",
      entityId: conflict.opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { claim: conflict.claim, resolution: input.resolution },
    },
  });

  return resolved;
}
