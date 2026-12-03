import "server-only";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import * as repo from "@/modules/database/repositories/review";
import type { ReviewDecisionKind, ReviewSubjectType } from "@/modules/database/schema";
import { requireReviewer } from "./authorisation";
import { requireReason } from "./shared";

const INTERNAL = systemContext("admin_console");

type CandidateStatus = "new" | "duplicate" | "related" | "ingested" | "ignored" | "error";

export interface AssignInput {
  readonly subjectType: ReviewSubjectType;
  readonly subjectId: string;
  readonly reviewerUserId?: string;
  readonly reason?: string;
}

/**
 * Assigns a record to a reviewer. Omitting the reviewer claims it for the
 * caller. The unique active-assignment index means two reviewers cannot both
 * hold the same record; the loser gets a conflict rather than a silent
 * overwrite.
 */
export async function assignReview(db: Database, actor: Actor, input: AssignInput) {
  const reviewer = await requireReviewer(db, actor, "review_candidate.assign");
  const target = input.reviewerUserId ?? reviewer.userId;

  const assignment = await repo.assignReviewer(db, INTERNAL, {
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    reviewerUserId: target,
    assignedByUserId: reviewer.userId,
    reason: input.reason ?? null,
  });

  await recordAuditEvent(db, {
    eventType: "review.assigned",
    entityType: input.subjectType,
    entityId: input.subjectId,
    actorType: "user",
    actorUserId: reviewer.userId,
    metadata: { assignedTo: target, assignmentId: assignment.id },
  });

  return assignment;
}

export async function releaseReview(
  db: Database,
  actor: Actor,
  input: { subjectType: ReviewSubjectType; subjectId: string; reason: string },
) {
  const reviewer = await requireReviewer(db, actor, "review_candidate.assign");
  const reason = requireReason(input.reason);

  const released = await repo.releaseAssignment(db, INTERNAL, {
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    releasedByUserId: reviewer.userId,
    reason,
  });

  await recordAuditEvent(db, {
    eventType: "review.released",
    entityType: input.subjectType,
    entityId: input.subjectId,
    actorType: "user",
    actorUserId: reviewer.userId,
    metadata: { assignmentId: released.id, reason },
  });

  return released;
}

export interface CandidateDecisionInput {
  readonly candidateId: string;
  readonly decision: ReviewDecisionKind;
  readonly reason: string;
  readonly notes?: string | null;
}

/**
 * Records a decision on a candidate. Accepting means the candidate is already
 * represented by a draft; this action never creates or publishes an
 * opportunity, it only moves the candidate out of the queue.
 */
export async function recordCandidateDecision(
  db: Database,
  actor: Actor,
  input: CandidateDecisionInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_candidate.edit");
  const reason = requireReason(input.reason);

  const candidate = await repo.findCandidateById(db, INTERNAL, input.candidateId);
  if (!candidate) throw new AppError("Candidate not found.", { code: "NOT_FOUND" });

  if (input.decision === "accept" && !candidate.opportunityId) {
    throw new AppError(
      "This candidate has no draft yet. Ingest it before accepting it.",
      { code: "CONFLICT" },
    );
  }

  const currentStatus = candidate.status as CandidateStatus;
  const nextStatus: CandidateStatus =
    input.decision === "accept"
      ? "ingested"
      : input.decision === "reject"
        ? "ignored"
        : currentStatus;

  if (nextStatus !== currentStatus && nextStatus !== "error") {
    await repo.setCandidateReviewStatus(db, INTERNAL, {
      candidateId: candidate.id,
      status: nextStatus,
    });
  }

  const decision = await repo.recordReviewDecision(db, INTERNAL, {
    subjectType: "candidate",
    subjectId: candidate.id,
    reviewerUserId: reviewer.userId,
    decision: input.decision,
    reason,
    notes: input.notes ?? null,
    previousState: currentStatus,
    newState: nextStatus,
  });

  await recordAuditEvent(db, {
    eventType: `candidate.${input.decision}`,
    entityType: "candidate",
    entityId: candidate.id,
    entityRef: candidate.originalUrl,
    actorType: "user",
    actorUserId: reviewer.userId,
    metadata: { previousStatus: currentStatus, newStatus: nextStatus },
  });

  return decision;
}

export async function recordOpportunityDecision(
  db: Database,
  actor: Actor,
  input: {
    opportunityId: string;
    decision: ReviewDecisionKind;
    reason: string;
    notes?: string | null;
  },
) {
  const reviewer = await requireReviewer(db, actor, "review_candidate.inspect");
  const reason = requireReason(input.reason);

  const opportunity = await repo.findOpportunityForReview(
    db,
    INTERNAL,
    input.opportunityId,
  );
  if (!opportunity) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });

  const decision = await repo.recordReviewDecision(db, INTERNAL, {
    subjectType: "opportunity",
    subjectId: opportunity.id,
    reviewerUserId: reviewer.userId,
    decision: input.decision,
    reason,
    notes: input.notes ?? null,
    previousState: opportunity.status,
    newState: opportunity.status,
  });

  await recordAuditEvent(db, {
    eventType: `opportunity.review_${input.decision}`,
    entityType: "opportunity",
    entityId: opportunity.id,
    actorType: "user",
    actorUserId: reviewer.userId,
    metadata: { decision: input.decision },
  });

  return decision;
}
