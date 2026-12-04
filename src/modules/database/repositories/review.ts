import "server-only";

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  isSystemContext,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import { auditValues, type RecordAuditEventInput } from "./audit";
import { isTransitionAllowed } from "./opportunities";
import {
  auditEvents,
  claimConflicts,
  discoveryCandidateMatches,
  discoveryCandidates,
  discoveryChangeAssessments,
  discoveryRuns,
  discoverySources,
  duplicateResolutions,
  evidenceDecisions,
  opportunities,
  type EvidenceClaim,
  opportunityEvidence,
  opportunitySourceChecks,
  opportunitySources,
  opportunityStatusHistory,
  opportunityVerifications,
  reviewAssignments,
  reviewDecisions,
  reviewTasks,
  reviewerEvents,
  reviewerPermissions,
  reviewers,
  users,
  type ClaimConflict,
  type ClaimConflictResolution,
  type DuplicateDecision,
  type EvidenceDecision,
  type EvidenceStatus,
  type OpportunityVerification,
  type ReviewDecisionKind,
  type ReviewSubjectType,
  type ReviewTask,
  type ReviewTaskType,
  type ReviewerPermission,
  type ReviewerStatus,
  type VerificationOutcome,
  type OpportunityStatus,
} from "../schema";

/**
 * Review persistence.
 *
 * Services decide policy and derive the reviewer from a session; these
 * functions are the storage layer and demand an internal context so a request
 * can never reach them directly. Every table that records a human decision is
 * append-only at the database level.
 */

/** Raw `execute` rows return timestamps as strings; normalise at the boundary. */
function toDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(value);
}

const ADMIN = ["admin_console"] as const;
const ADMIN_OR_JOB = ["admin_console", "background_job"] as const;

// ---------------------------------------------------------------------------
// Reviewer grants
// ---------------------------------------------------------------------------

export interface ReviewerAccessRow {
  readonly userId: string;
  readonly status: ReviewerStatus;
  readonly grantedAt: Date;
  readonly permissions: readonly ReviewerPermission[];
}

/** A reviewer reading their own grant. An actor may only read their own row. */
export async function findReviewerAccess(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<ReviewerAccessRow | undefined> {
  if (!isSystemContext(context) && context.userId !== userId) return undefined;

  const [grant] = await db
    .select()
    .from(reviewers)
    .where(eq(reviewers.userId, userId))
    .limit(1);
  if (!grant) return undefined;

  const permissions = await db
    .select({ permission: reviewerPermissions.permission })
    .from(reviewerPermissions)
    .where(
      and(
        eq(reviewerPermissions.reviewerUserId, userId),
        isNull(reviewerPermissions.revokedAt),
      ),
    );

  return {
    userId: grant.userId,
    status: grant.status,
    grantedAt: grant.grantedAt,
    permissions: permissions.map((row) => row.permission),
  };
}

export interface GrantReviewerInput {
  readonly userId: string;
  readonly grantedByUserId: string;
  readonly reason: string;
  readonly permissions: readonly ReviewerPermission[];
}

export async function grantReviewer(
  db: Database,
  context: AccessContext,
  input: GrantReviewerInput,
): Promise<void> {
  requireSystemContext(context, ADMIN);

  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ status: reviewers.status })
      .from(reviewers)
      .where(eq(reviewers.userId, input.userId))
      .for("update");

    if (existing) {
      if (existing.status === "active") {
        throw new AppError("This account is already an active reviewer.", {
          code: "CONFLICT",
        });
      }
      await tx
        .update(reviewers)
        .set({
          status: "active",
          suspendedAt: null,
          suspensionReason: null,
          revokedAt: null,
          revokedByUserId: null,
          revokedReason: null,
          grantedByUserId: input.grantedByUserId,
          grantedAt: new Date(),
          grantReason: input.reason,
        })
        .where(eq(reviewers.userId, input.userId));
    } else {
      await tx.insert(reviewers).values({
        userId: input.userId,
        status: "active",
        grantedByUserId: input.grantedByUserId,
        grantReason: input.reason,
      });
    }

    for (const permission of input.permissions) {
      await tx
        .insert(reviewerPermissions)
        .values({
          reviewerUserId: input.userId,
          permission,
          grantedByUserId: input.grantedByUserId,
        })
        .onConflictDoNothing();
    }

    await tx.insert(reviewerEvents).values({
      reviewerUserId: input.userId,
      eventType: "granted",
      actorUserId: input.grantedByUserId,
      reason: input.reason,
      metadata: { permissions: input.permissions },
    });
  });
}

export interface ReviewerStatusChangeInput {
  readonly userId: string;
  readonly actorUserId: string;
  readonly reason: string;
}

export async function suspendReviewer(
  db: Database,
  context: AccessContext,
  input: ReviewerStatusChangeInput,
): Promise<void> {
  requireSystemContext(context, ADMIN);

  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select()
      .from(reviewers)
      .where(eq(reviewers.userId, input.userId))
      .for("update");
    if (!grant) throw new AppError("Reviewer not found.", { code: "NOT_FOUND" });
    if (grant.status !== "active") {
      throw new AppError("Only an active reviewer can be suspended.", {
        code: "CONFLICT",
      });
    }

    await tx
      .update(reviewers)
      .set({
        status: "suspended",
        suspendedAt: new Date(),
        suspensionReason: input.reason,
      })
      .where(eq(reviewers.userId, input.userId));

    await tx
      .update(reviewAssignments)
      .set({
        releasedAt: new Date(),
        releasedByUserId: input.actorUserId,
        releaseReason: "reviewer suspended",
      })
      .where(
        and(
          eq(reviewAssignments.reviewerUserId, input.userId),
          isNull(reviewAssignments.releasedAt),
        ),
      );

    await tx.insert(reviewerEvents).values({
      reviewerUserId: input.userId,
      eventType: "suspended",
      actorUserId: input.actorUserId,
      reason: input.reason,
    });
  });
}

export async function reactivateReviewer(
  db: Database,
  context: AccessContext,
  input: ReviewerStatusChangeInput,
): Promise<void> {
  requireSystemContext(context, ADMIN);

  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select()
      .from(reviewers)
      .where(eq(reviewers.userId, input.userId))
      .for("update");
    if (!grant) throw new AppError("Reviewer not found.", { code: "NOT_FOUND" });
    if (grant.status !== "suspended") {
      throw new AppError("Only a suspended reviewer can be reactivated.", {
        code: "CONFLICT",
      });
    }

    await tx
      .update(reviewers)
      .set({ status: "active", suspendedAt: null, suspensionReason: null })
      .where(eq(reviewers.userId, input.userId));

    await tx.insert(reviewerEvents).values({
      reviewerUserId: input.userId,
      eventType: "reactivated",
      actorUserId: input.actorUserId,
      reason: input.reason,
    });
  });
}

export async function revokeReviewer(
  db: Database,
  context: AccessContext,
  input: ReviewerStatusChangeInput,
): Promise<void> {
  requireSystemContext(context, ADMIN);

  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select()
      .from(reviewers)
      .where(eq(reviewers.userId, input.userId))
      .for("update");
    if (!grant) throw new AppError("Reviewer not found.", { code: "NOT_FOUND" });
    if (grant.status === "revoked") {
      throw new AppError("Reviewer is already revoked.", { code: "CONFLICT" });
    }

    const now = new Date();
    await tx
      .update(reviewers)
      .set({
        status: "revoked",
        revokedAt: now,
        revokedByUserId: input.actorUserId,
        revokedReason: input.reason,
      })
      .where(eq(reviewers.userId, input.userId));

    await tx
      .update(reviewerPermissions)
      .set({
        revokedAt: now,
        revokedByUserId: input.actorUserId,
        revokeReason: input.reason,
      })
      .where(
        and(
          eq(reviewerPermissions.reviewerUserId, input.userId),
          isNull(reviewerPermissions.revokedAt),
        ),
      );

    await tx
      .update(reviewAssignments)
      .set({
        releasedAt: now,
        releasedByUserId: input.actorUserId,
        releaseReason: "reviewer revoked",
      })
      .where(
        and(
          eq(reviewAssignments.reviewerUserId, input.userId),
          isNull(reviewAssignments.releasedAt),
        ),
      );

    await tx.insert(reviewerEvents).values({
      reviewerUserId: input.userId,
      eventType: "revoked",
      actorUserId: input.actorUserId,
      reason: input.reason,
    });
  });
}

export interface PermissionChangeInput {
  readonly userId: string;
  readonly actorUserId: string;
  readonly permission: ReviewerPermission;
  readonly reason: string;
}

export async function grantReviewerPermission(
  db: Database,
  context: AccessContext,
  input: PermissionChangeInput,
): Promise<void> {
  requireSystemContext(context, ADMIN);

  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select({ status: reviewers.status })
      .from(reviewers)
      .where(eq(reviewers.userId, input.userId))
      .for("update");
    if (!grant) throw new AppError("Reviewer not found.", { code: "NOT_FOUND" });
    if (grant.status !== "active") {
      throw new AppError("Only an active reviewer can receive permissions.", {
        code: "CONFLICT",
      });
    }

    await tx
      .insert(reviewerPermissions)
      .values({
        reviewerUserId: input.userId,
        permission: input.permission,
        grantedByUserId: input.actorUserId,
      })
      .onConflictDoNothing();

    await tx.insert(reviewerEvents).values({
      reviewerUserId: input.userId,
      eventType: "permission_granted",
      actorUserId: input.actorUserId,
      permission: input.permission,
      reason: input.reason,
    });
  });
}

export async function revokeReviewerPermission(
  db: Database,
  context: AccessContext,
  input: PermissionChangeInput,
): Promise<void> {
  requireSystemContext(context, ADMIN);

  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(reviewerPermissions)
      .set({
        revokedAt: new Date(),
        revokedByUserId: input.actorUserId,
        revokeReason: input.reason,
      })
      .where(
        and(
          eq(reviewerPermissions.reviewerUserId, input.userId),
          eq(reviewerPermissions.permission, input.permission),
          isNull(reviewerPermissions.revokedAt),
        ),
      )
      .returning();

    if (!row) {
      throw new AppError("That permission is not active for this reviewer.", {
        code: "NOT_FOUND",
      });
    }

    await tx.insert(reviewerEvents).values({
      reviewerUserId: input.userId,
      eventType: "permission_revoked",
      actorUserId: input.actorUserId,
      permission: input.permission,
      reason: input.reason,
    });
  });
}

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------

export interface AssignReviewerInput {
  readonly subjectType: ReviewSubjectType;
  readonly subjectId: string;
  readonly reviewerUserId: string;
  readonly assignedByUserId: string;
  readonly reason?: string | null;
}

export async function assignReviewer(
  db: Database,
  context: AccessContext,
  input: AssignReviewerInput,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [grant] = await tx
      .select({ status: reviewers.status })
      .from(reviewers)
      .where(eq(reviewers.userId, input.reviewerUserId));
    if (!grant || grant.status !== "active") {
      throw new AppError("A suspended or unknown reviewer cannot be assigned.", {
        code: "CONFLICT",
      });
    }

    const [row] = await tx
      .insert(reviewAssignments)
      .values({
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        reviewerUserId: input.reviewerUserId,
        assignedByUserId: input.assignedByUserId,
        releaseReason: null,
      })
      .onConflictDoNothing()
      .returning();

    if (!row) {
      throw new AppError("This record is already assigned to a reviewer.", {
        code: "CONFLICT",
      });
    }
    return row;
  });
}

export async function releaseAssignment(
  db: Database,
  context: AccessContext,
  input: {
    subjectType: ReviewSubjectType;
    subjectId: string;
    releasedByUserId: string;
    reason: string;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .update(reviewAssignments)
    .set({
      releasedAt: new Date(),
      releasedByUserId: input.releasedByUserId,
      releaseReason: input.reason,
    })
    .where(
      and(
        eq(reviewAssignments.subjectType, input.subjectType),
        eq(reviewAssignments.subjectId, input.subjectId),
        isNull(reviewAssignments.releasedAt),
      ),
    )
    .returning();

  if (!row) {
    throw new AppError("This record is not currently assigned.", { code: "NOT_FOUND" });
  }
  return row;
}

export async function findActiveAssignment(
  db: Database,
  context: AccessContext,
  subjectType: ReviewSubjectType,
  subjectId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(reviewAssignments)
    .where(
      and(
        eq(reviewAssignments.subjectType, subjectType),
        eq(reviewAssignments.subjectId, subjectId),
        isNull(reviewAssignments.releasedAt),
      ),
    );
  return row;
}

export async function listAssignmentHistory(
  db: Database,
  context: AccessContext,
  subjectType: ReviewSubjectType,
  subjectId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(reviewAssignments)
    .where(
      and(
        eq(reviewAssignments.subjectType, subjectType),
        eq(reviewAssignments.subjectId, subjectId),
      ),
    )
    .orderBy(desc(reviewAssignments.assignedAt));
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export interface RecordReviewDecisionInput {
  readonly subjectType: ReviewSubjectType;
  readonly subjectId: string;
  readonly reviewerUserId: string;
  readonly decision: ReviewDecisionKind;
  readonly reason: string;
  readonly notes?: string | null;
  readonly previousState?: string | null;
  readonly newState?: string | null;
}

export async function recordReviewDecision(
  db: Database,
  context: AccessContext,
  input: RecordReviewDecisionInput,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .insert(reviewDecisions)
    .values({
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      reviewerUserId: input.reviewerUserId,
      decision: input.decision,
      reason: input.reason,
      notes: input.notes ?? null,
      previousState: input.previousState ?? null,
      newState: input.newState ?? null,
    })
    .returning();

  if (!row)
    throw new AppError("Review decision insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function listReviewDecisions(
  db: Database,
  context: AccessContext,
  subjectType: ReviewSubjectType,
  subjectId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(reviewDecisions)
    .where(
      and(
        eq(reviewDecisions.subjectType, subjectType),
        eq(reviewDecisions.subjectId, subjectId),
      ),
    )
    .orderBy(desc(reviewDecisions.createdAt));
}

// ---------------------------------------------------------------------------
// Evidence
// ---------------------------------------------------------------------------

export interface ApplyEvidenceDecisionInput {
  readonly evidenceId: string;
  readonly reviewerUserId: string;
  readonly decision: EvidenceDecision;
  readonly reason: string;
  readonly notes?: string | null;
  readonly evidenceVersion: string;
  readonly audit?: RecordAuditEventInput;
}

const EVIDENCE_STATUS_FOR: Record<EvidenceDecision, EvidenceStatus | null> = {
  accept: "accepted",
  reject: "rejected",
  inconclusive: "inconclusive",
  request_more: null,
};

export async function applyEvidenceDecision(
  db: Database,
  context: AccessContext,
  input: ApplyEvidenceDecisionInput,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [evidence] = await tx
      .select()
      .from(opportunityEvidence)
      .where(eq(opportunityEvidence.id, input.evidenceId))
      .for("update");
    if (!evidence) throw new AppError("Evidence not found.", { code: "NOT_FOUND" });

    const [source] = await tx
      .select({ opportunityId: opportunitySources.opportunityId })
      .from(opportunitySources)
      .where(eq(opportunitySources.id, evidence.sourceId));
    if (!source || source.opportunityId !== evidence.opportunityId) {
      throw new AppError("This evidence does not belong to the opportunity it cites.", {
        code: "BAD_REQUEST",
      });
    }

    const nextStatus = EVIDENCE_STATUS_FOR[input.decision];
    if (nextStatus !== null) {
      await tx
        .update(opportunityEvidence)
        .set({
          status: nextStatus,
          reviewerUserId: input.reviewerUserId,
          reviewedAt: new Date(),
          reviewerNote: input.notes ?? input.reason,
        })
        .where(eq(opportunityEvidence.id, evidence.id));
    }

    const [decision] = await tx
      .insert(evidenceDecisions)
      .values({
        evidenceId: evidence.id,
        reviewerUserId: input.reviewerUserId,
        decision: input.decision,
        reason: input.reason,
        notes: input.notes ?? null,
        evidenceVersion: input.evidenceVersion,
      })
      .returning();

    if (!decision) {
      throw new AppError("Evidence decision insert returned no row.", {
        code: "INTERNAL",
      });
    }
    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return { decision, evidenceId: evidence.id, opportunityId: evidence.opportunityId };
  });
}

export async function listEvidenceDecisions(
  db: Database,
  context: AccessContext,
  evidenceId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(evidenceDecisions)
    .where(eq(evidenceDecisions.evidenceId, evidenceId))
    .orderBy(desc(evidenceDecisions.createdAt));
}

export async function listEvidenceForOpportunity(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(opportunityEvidence)
    .where(eq(opportunityEvidence.opportunityId, opportunityId))
    .orderBy(asc(opportunityEvidence.claim), desc(opportunityEvidence.capturedAt));
}

export async function markEvidenceRequiresRecheck(
  db: Database,
  context: AccessContext,
  input: { opportunityId: string; claims: readonly string[] },
): Promise<number> {
  requireSystemContext(context, ADMIN_OR_JOB);
  if (input.claims.length === 0) return 0;

  const rows = await db
    .update(opportunityEvidence)
    .set({ status: "requires_recheck" })
    .where(
      and(
        eq(opportunityEvidence.opportunityId, input.opportunityId),
        eq(opportunityEvidence.status, "accepted"),
        inArray(opportunityEvidence.claim, input.claims as readonly EvidenceClaim[]),
      ),
    )
    .returning({ id: opportunityEvidence.id });

  return rows.length;
}

// ---------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------

export async function createClaimConflict(
  db: Database,
  context: AccessContext,
  input: {
    opportunityId: string;
    claim: string;
    evidenceAId: string;
    evidenceBId: string;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .insert(claimConflicts)
    .values({
      opportunityId: input.opportunityId,
      claim: input.claim as never,
      evidenceAId: input.evidenceAId,
      evidenceBId: input.evidenceBId,
    })
    .onConflictDoNothing()
    .returning();
  return row;
}

export async function listOpenConflicts(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<ClaimConflict[]> {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(claimConflicts)
    .where(
      and(
        eq(claimConflicts.opportunityId, opportunityId),
        eq(claimConflicts.status, "open"),
      ),
    )
    .orderBy(desc(claimConflicts.createdAt));
}

export async function resolveClaimConflict(
  db: Database,
  context: AccessContext,
  input: {
    conflictId: string;
    resolution: ClaimConflictResolution;
    note: string;
    resolvedByUserId: string;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(claimConflicts)
      .set({
        status: "resolved",
        resolution: input.resolution,
        resolutionNote: input.note,
        resolvedByUserId: input.resolvedByUserId,
        resolvedAt: new Date(),
      })
      .where(
        and(eq(claimConflicts.id, input.conflictId), eq(claimConflicts.status, "open")),
      )
      .returning();

    if (!row) {
      throw new AppError("Conflict not found or already resolved.", {
        code: "NOT_FOUND",
      });
    }
    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return row;
  });
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export async function recordVerification(
  db: Database,
  context: AccessContext,
  input: {
    opportunityId: string;
    reviewerUserId: string;
    outcome: VerificationOutcome;
    checklist: Record<string, unknown>;
    reason: string;
  },
): Promise<OpportunityVerification> {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .insert(opportunityVerifications)
    .values({
      opportunityId: input.opportunityId,
      reviewerUserId: input.reviewerUserId,
      outcome: input.outcome,
      checklist: input.checklist,
      reason: input.reason,
    })
    .returning();

  if (!row)
    throw new AppError("Verification insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function findLatestVerification(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(opportunityVerifications)
    .where(eq(opportunityVerifications.opportunityId, opportunityId))
    .orderBy(desc(opportunityVerifications.createdAt))
    .limit(1);
  return row;
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

export async function recordDuplicateResolution(
  db: Database,
  context: AccessContext,
  input: {
    matchId: string;
    reviewerUserId: string;
    decision: DuplicateDecision;
    canonicalOpportunityId?: string | null;
    candidateId?: string | null;
    mergeFromOpportunityId?: string | null;
    reason: string;
    notes?: string | null;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(discoveryCandidateMatches)
      .where(eq(discoveryCandidateMatches.id, input.matchId))
      .for("update");
    if (!match) throw new AppError("Duplicate match not found.", { code: "NOT_FOUND" });
    if (match.status !== "pending_review" && match.status !== "unresolved") {
      throw new AppError("This duplicate match has already been resolved.", {
        code: "CONFLICT",
      });
    }

    const [row] = await tx
      .insert(duplicateResolutions)
      .values({
        matchId: input.matchId,
        reviewerUserId: input.reviewerUserId,
        decision: input.decision,
        canonicalOpportunityId: input.canonicalOpportunityId ?? null,
        reason: input.reason,
        notes: input.notes ?? null,
      })
      .onConflictDoNothing()
      .returning();

    if (!row) {
      throw new AppError("This duplicate match has already been resolved.", {
        code: "CONFLICT",
      });
    }

    await tx
      .update(discoveryCandidateMatches)
      .set({
        status: matchStatusFor(input.decision),
        resolvedAt: new Date(),
        resolutionNote: input.reason,
      })
      .where(eq(discoveryCandidateMatches.id, input.matchId));

    if (input.decision === "confirmed_duplicate" && input.mergeFromOpportunityId) {
      const canonicalId = input.canonicalOpportunityId;
      if (!canonicalId) {
        throw new AppError("A confirmed duplicate needs a canonical record.", {
          code: "BAD_REQUEST",
        });
      }
      await mergeWithinTransaction(tx, {
        duplicateOpportunityId: input.mergeFromOpportunityId,
        canonicalOpportunityId: canonicalId,
        actorUserId: input.reviewerUserId,
        reason: input.reason,
      });
    }

    if (input.candidateId) {
      const candidateStatus =
        input.decision === "confirmed_duplicate"
          ? "duplicate"
          : input.decision === "related_programme"
            ? "related"
            : input.decision === "request_more"
              ? "new"
              : "new";
      await tx.execute(sql`
        update discovery_candidates set status = ${candidateStatus}
         where id = ${input.candidateId}
      `);
    }

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return row;
  });
}

function matchStatusFor(decision: DuplicateDecision): string {
  switch (decision) {
    case "confirmed_duplicate":
      return "confirmed_duplicate";
    case "not_duplicate":
      return "not_a_duplicate";
    case "related_programme":
      return "related_programme";
    case "keep_separate":
      return "not_a_duplicate";
    case "request_more":
      return "unresolved";
  }
}

export async function findDuplicateResolution(
  db: Database,
  context: AccessContext,
  matchId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(duplicateResolutions)
    .where(eq(duplicateResolutions.matchId, matchId))
    .limit(1);
  return row;
}

/**
 * Marks a record as merged into a canonical one. The record keeps its sources,
 * evidence and history; it is archived so it can never be published, and the
 * mapping can be cleared to reverse the merge.
 */
export async function mergeOpportunityInto(
  db: Database,
  context: AccessContext,
  input: {
    duplicateOpportunityId: string;
    canonicalOpportunityId: string;
    actorUserId: string;
    reason: string;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction((tx) => mergeWithinTransaction(tx, input));
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function mergeWithinTransaction(
  tx: Transaction,
  input: {
    duplicateOpportunityId: string;
    canonicalOpportunityId: string;
    actorUserId: string;
    reason: string;
  },
) {
  const [current] = await tx
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, input.duplicateOpportunityId))
    .for("update");
  if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
  if (current.id === input.canonicalOpportunityId) {
    throw new AppError("A record cannot be merged into itself.", { code: "BAD_REQUEST" });
  }
  if (current.status === "published" || current.status === "suspended") {
    throw new AppError("Unpublish the record before merging it.", { code: "CONFLICT" });
  }

  const [canonical] = await tx
    .select({ id: opportunities.id, mergedInto: opportunities.mergedIntoOpportunityId })
    .from(opportunities)
    .where(eq(opportunities.id, input.canonicalOpportunityId));
  if (!canonical) {
    throw new AppError("Canonical opportunity not found.", { code: "NOT_FOUND" });
  }
  if (canonical.mergedInto) {
    throw new AppError("The canonical record is itself merged into another record.", {
      code: "CONFLICT",
    });
  }

  const [updated] = await tx
    .update(opportunities)
    .set({
      mergedIntoOpportunityId: input.canonicalOpportunityId,
      status: "archived",
      archivedAt: current.archivedAt ?? new Date(),
    })
    .where(eq(opportunities.id, current.id))
    .returning();

  if (!updated) throw new AppError("Merge update returned no row.", { code: "INTERNAL" });

  await tx.insert(opportunityStatusHistory).values({
    opportunityId: current.id,
    fromStatus: current.status,
    toStatus: "archived",
    actorType: "user",
    actorUserId: input.actorUserId,
    reason: input.reason,
  });

  return updated;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export async function createTaskIfAbsent(
  db: Database,
  context: AccessContext,
  input: {
    taskType: ReviewTaskType;
    subjectType: ReviewSubjectType;
    subjectId: string;
    priority: number;
    reason: string;
    metadata?: Record<string, unknown>;
    createdByUserId?: string | null;
  },
): Promise<ReviewTask | undefined> {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .insert(reviewTasks)
    .values({
      taskType: input.taskType,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      priority: input.priority,
      reason: input.reason,
      metadata: input.metadata ?? {},
      createdByType: input.createdByUserId ? "user" : "system",
      createdByUserId: input.createdByUserId ?? null,
    })
    .onConflictDoNothing()
    .returning();
  return row;
}

export async function listOpenTasks(
  db: Database,
  context: AccessContext,
  subjectType: ReviewSubjectType,
  subjectId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(reviewTasks)
    .where(
      and(
        eq(reviewTasks.subjectType, subjectType),
        eq(reviewTasks.subjectId, subjectId),
        inArray(reviewTasks.status, ["open", "in_progress"]),
      ),
    )
    .orderBy(asc(reviewTasks.priority), desc(reviewTasks.createdAt));
}

export async function resolveTask(
  db: Database,
  context: AccessContext,
  input: {
    taskId: string;
    expectedVersion: number;
    status: "resolved" | "dismissed";
    resolvedByUserId: string;
    note: string;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(reviewTasks)
      .set({
        status: input.status,
        resolvedAt: new Date(),
        resolvedByUserId: input.resolvedByUserId,
        resolutionNote: input.note,
        version: sql`${reviewTasks.version} + 1`,
      })
      .where(
        and(
          eq(reviewTasks.id, input.taskId),
          eq(reviewTasks.version, input.expectedVersion),
          inArray(reviewTasks.status, ["open", "in_progress"]),
        ),
      )
      .returning();

    if (!row) {
      const [existing] = await tx
        .select({ version: reviewTasks.version, status: reviewTasks.status })
        .from(reviewTasks)
        .where(eq(reviewTasks.id, input.taskId));
      if (!existing) throw new AppError("Task not found.", { code: "NOT_FOUND" });
      throw new AppError("This task changed since you loaded it. Reload and try again.", {
        code: "CONFLICT",
        details: { currentVersion: existing.version, status: existing.status },
      });
    }

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return row;
  });
}

export async function listTasksForSubject(
  db: Database,
  context: AccessContext,
  subjectType: ReviewSubjectType,
  subjectId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(reviewTasks)
    .where(
      and(eq(reviewTasks.subjectType, subjectType), eq(reviewTasks.subjectId, subjectId)),
    )
    .orderBy(desc(reviewTasks.createdAt));
}

// ---------------------------------------------------------------------------
// Discovery change assessments
// ---------------------------------------------------------------------------

export interface UnassessedChange {
  readonly changeId: string;
  readonly candidateId: string;
  readonly opportunityId: string | null;
  readonly changedFields: string[];
  readonly detectedAt: Date;
}

export async function listUnassessedChanges(
  db: Database,
  context: AccessContext,
  limit = 200,
): Promise<UnassessedChange[]> {
  requireSystemContext(context, ADMIN_OR_JOB);

  const rows = await db.execute<{
    id: string;
    candidate_id: string;
    opportunity_id: string | null;
    changed_fields: string[];
    detected_at: Date;
  }>(sql`
    select c.id, c.candidate_id, dc.opportunity_id, c.changed_fields, c.detected_at
      from discovery_candidate_changes c
      left join discovery_change_assessments a on a.change_id = c.id
      join discovery_candidates dc on dc.id = c.candidate_id
     where a.change_id is null
     order by c.detected_at asc
     limit ${limit}
  `);

  return rows.map((row) => ({
    changeId: row.id,
    candidateId: row.candidate_id,
    opportunityId: row.opportunity_id,
    changedFields: row.changed_fields,
    detectedAt: toDate(row.detected_at) as Date,
  }));
}

export async function recordChangeAssessment(
  db: Database,
  context: AccessContext,
  input: {
    changeId: string;
    impact: "material" | "non_material";
    reason: string;
    reviewTaskId?: string | null;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  await db
    .insert(discoveryChangeAssessments)
    .values({
      changeId: input.changeId,
      impact: input.impact,
      reason: input.reason,
      reviewTaskId: input.reviewTaskId ?? null,
    })
    .onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// Source checks
// ---------------------------------------------------------------------------

export async function recordSourceCheckWithActor(
  db: Database,
  context: AccessContext,
  input: {
    sourceId: string;
    outcome: "ok" | "changed" | "unreachable";
    httpStatus?: number | null;
    contentSha256?: string | null;
    note?: string | null;
    checkedAt?: Date;
    checkedByUserId?: string | null;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const checkedAt = input.checkedAt ?? new Date();
    const [check] = await tx
      .insert(opportunitySourceChecks)
      .values({
        sourceId: input.sourceId,
        checkedAt,
        outcome: input.outcome,
        httpStatus: input.httpStatus ?? null,
        contentSha256: input.contentSha256 ?? null,
        note: input.note ?? null,
        checkedByUserId: input.checkedByUserId ?? null,
      })
      .returning();

    if (!check) {
      throw new AppError("Source check insert returned no row.", { code: "INTERNAL" });
    }

    // A failed or changed check is an attempt, not a success: the successful
    // timestamps stay where they are.
    const succeeded = input.outcome === "ok";
    const [source] = await tx
      .update(opportunitySources)
      .set({
        lastAttemptedAt: checkedAt,
        ...(succeeded ? { lastCheckedAt: checkedAt, lastSuccessAt: checkedAt } : {}),
        ...(input.outcome === "unreachable" ? { status: "unreachable" as const } : {}),
        ...(input.outcome === "changed" ? { status: "stale" as const } : {}),
      })
      .where(eq(opportunitySources.id, input.sourceId))
      .returning({ opportunityId: opportunitySources.opportunityId });

    if (!source) throw new AppError("Source not found.", { code: "NOT_FOUND" });

    if (succeeded) {
      await tx
        .update(opportunities)
        .set({ lastSourceCheckedAt: checkedAt })
        .where(eq(opportunities.id, source.opportunityId));
    }

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return check;
  });
}

export async function listSourcesForOpportunity(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.opportunityId, opportunityId))
    .orderBy(desc(opportunitySources.createdAt));
}

export async function listSourceChecks(
  db: Database,
  context: AccessContext,
  sourceId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(opportunitySourceChecks)
    .where(eq(opportunitySourceChecks.sourceId, sourceId))
    .orderBy(desc(opportunitySourceChecks.checkedAt));
}

// ---------------------------------------------------------------------------
// Review queue
// ---------------------------------------------------------------------------

export const REVIEW_QUEUE_CATEGORIES = [
  "new_candidate",
  "draft",
  "pending_evidence",
  "duplicate",
  "conflict",
  "material_change",
  "expired",
  "withdrawn",
  "reverification",
  "reconsideration",
] as const;

export type ReviewQueueCategory = (typeof REVIEW_QUEUE_CATEGORIES)[number];

export interface ReviewQueueRow {
  readonly category: ReviewQueueCategory;
  readonly subjectType: ReviewSubjectType;
  readonly subjectId: string;
  readonly title: string;
  readonly providerName: string | null;
  readonly sourceId: string | null;
  readonly sourceName: string | null;
  readonly sourceType: string | null;
  readonly countryCode: string | null;
  readonly categorySlug: string | null;
  readonly discoveredAt: Date;
  readonly lastCheckedAt: Date | null;
  readonly pendingClaims: number;
  readonly openConflicts: number;
  readonly duplicateCount: number;
  readonly priority: number;
  readonly status: string;
  readonly assignedReviewerId: string | null;
  readonly taskId: string | null;
  readonly taskVersion: number | null;
}

export interface ReviewQueueFilters {
  readonly category?: ReviewQueueCategory | undefined;
  readonly status?: string | undefined;
  readonly sourceId?: string | undefined;
  readonly countryCode?: string | undefined;
  readonly categorySlug?: string | undefined;
  readonly assignedReviewerId?: string | undefined;
  readonly unassigned?: boolean | undefined;
  readonly olderThanDays?: number | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/**
 * One query for the whole queue: each category is a branch of a UNION ALL, so
 * pagination is global and stable, and the per-category counts come from the
 * same source of truth.
 */
function queueSourceSql() {
  return sql`
    select 'new_candidate'::text as category, 'candidate'::text as subject_type, c.id as subject_id,
           coalesce(c.extracted->'title'->>'value', c.original_url) as title,
           c.extracted->'providerName'->>'value' as provider_name,
           s.id as source_id, s.name as source_name, s.category as source_type,
           s.country_code, null::text as category_slug,
           c.first_seen_at as discovered_at, s.last_success_at as last_checked_at,
           0 as pending_claims, 0 as open_conflicts,
           (select count(*)::int from discovery_candidate_matches m
             where m.candidate_id = c.id and m.status = 'pending_review') as duplicate_count,
           3 as priority, c.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'candidate' and ra.subject_id = c.id and ra.released_at is null limit 1) as assigned_reviewer_id,
           null::uuid as task_id, null::int as task_version
      from discovery_candidates c
      join discovery_sources s on s.id = c.source_id
     where c.status = 'new'

    union all

    select 'duplicate', 'candidate', c.id,
           coalesce(c.extracted->'title'->>'value', c.original_url),
           c.extracted->'providerName'->>'value',
           s.id, s.name, s.category, s.country_code, null::text,
           c.first_seen_at, s.last_success_at, 0, 0,
           (select count(*)::int from discovery_candidate_matches m
             where m.candidate_id = c.id and m.status = 'pending_review'),
           2, c.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'candidate' and ra.subject_id = c.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from discovery_candidates c
      join discovery_sources s on s.id = c.source_id
     where c.status = 'related'
        or exists (select 1 from discovery_candidate_matches m
                    where m.candidate_id = c.id and m.status = 'pending_review')

    union all

    select 'draft', 'opportunity', o.id, o.title, p.official_name,
           (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
             order by c.first_seen_at desc limit 1),
           (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
             order by oc.country_code limit 1),
           (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
             order by cat.category_slug limit 1),
           o.created_at, o.last_source_checked_at,
           (select count(*)::int from opportunity_evidence e where e.opportunity_id = o.id and e.status = 'pending'),
           (select count(*)::int from claim_conflicts cc where cc.opportunity_id = o.id and cc.status = 'open'),
           (select count(*)::int from discovery_candidate_matches m
             where m.matched_opportunity_id = o.id and m.status = 'pending_review'),
           3, o.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'opportunity' and ra.subject_id = o.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where o.status = 'draft' and o.merged_into_opportunity_id is null

    union all

    select 'pending_evidence', 'opportunity', o.id, o.title, p.official_name,
           (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
             order by c.first_seen_at desc limit 1),
           (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
             order by oc.country_code limit 1),
           (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
             order by cat.category_slug limit 1),
           o.created_at, o.last_source_checked_at,
           (select count(*)::int from opportunity_evidence e where e.opportunity_id = o.id and e.status = 'pending'),
           (select count(*)::int from claim_conflicts cc where cc.opportunity_id = o.id and cc.status = 'open'),
           0,
           2, o.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'opportunity' and ra.subject_id = o.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where o.status in ('draft', 'pending_review', 'verified')
       and o.merged_into_opportunity_id is null
       and exists (select 1 from opportunity_evidence e
                    where e.opportunity_id = o.id and e.status = 'pending')

    union all

    select 'conflict', 'opportunity', o.id, o.title, p.official_name,
           (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
             order by c.first_seen_at desc limit 1),
           (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
             order by oc.country_code limit 1),
           (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
             order by cat.category_slug limit 1),
           o.created_at, o.last_source_checked_at,
           (select count(*)::int from opportunity_evidence e where e.opportunity_id = o.id and e.status = 'pending'),
           (select count(*)::int from claim_conflicts cc where cc.opportunity_id = o.id and cc.status = 'open'),
           0,
           1, o.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'opportunity' and ra.subject_id = o.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where exists (select 1 from claim_conflicts cc
                    where cc.opportunity_id = o.id and cc.status = 'open')

    union all

    select 'material_change', t.subject_type::text, t.subject_id,
           coalesce(cb.title, ob.title, t.reason),
           coalesce(cb.provider_name, ob.provider_name),
           coalesce(cb.source_id, ob.source_id),
           coalesce(cb.source_name, ob.source_name),
           coalesce(cb.source_type, ob.source_type),
           coalesce(cb.country_code, ob.country_code),
           coalesce(cb.category_slug, ob.category_slug),
           t.created_at,
           coalesce(cb.last_checked_at, ob.last_checked_at),
           coalesce(cb.pending_claims, ob.pending_claims, 0),
           coalesce(cb.open_conflicts, ob.open_conflicts, 0),
           coalesce(cb.duplicate_count, ob.duplicate_count, 0),
           t.priority, t.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = t.subject_type and ra.subject_id = t.subject_id and ra.released_at is null limit 1),
           t.id, t.version
      from review_tasks t
      left join (
        select c.id, coalesce(c.extracted->'title'->>'value', c.original_url) as title,
               c.extracted->'providerName'->>'value' as provider_name,
               s.id as source_id, s.name as source_name, s.category as source_type,
               s.country_code, null::text as category_slug,
               s.last_success_at as last_checked_at, 0 as pending_claims,
               0 as open_conflicts,
               (select count(*)::int from discovery_candidate_matches m
                 where m.candidate_id = c.id and m.status = 'pending_review') as duplicate_count
          from discovery_candidates c join discovery_sources s on s.id = c.source_id
      ) cb on t.subject_type = 'candidate' and cb.id = t.subject_id
      left join (
        select o.id, o.title, p.official_name as provider_name,
               (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
                 order by c.first_seen_at desc limit 1) as source_id,
               (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
                 order by src.created_at desc limit 1) as source_name,
               (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
                 order by src.created_at desc limit 1) as source_type,
               (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
                 order by oc.country_code limit 1) as country_code,
               (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
                 order by cat.category_slug limit 1) as category_slug,
               o.last_source_checked_at as last_checked_at,
               (select count(*)::int from opportunity_evidence e where e.opportunity_id = o.id and e.status = 'pending') as pending_claims,
               (select count(*)::int from claim_conflicts cc where cc.opportunity_id = o.id and cc.status = 'open') as open_conflicts,
               (select count(*)::int from discovery_candidate_matches m
                 where m.matched_opportunity_id = o.id and m.status = 'pending_review') as duplicate_count
          from opportunities o join funding_providers p on p.id = o.provider_id
      ) ob on t.subject_type = 'opportunity' and ob.id = t.subject_id
     where t.task_type = 'material_change' and t.status in ('open', 'in_progress')

    union all

    select 'reverification', t.subject_type::text, t.subject_id,
           coalesce(cb.title, ob.title, t.reason),
           coalesce(cb.provider_name, ob.provider_name),
           coalesce(cb.source_id, ob.source_id),
           coalesce(cb.source_name, ob.source_name),
           coalesce(cb.source_type, ob.source_type),
           coalesce(cb.country_code, ob.country_code),
           coalesce(cb.category_slug, ob.category_slug),
           t.created_at,
           coalesce(cb.last_checked_at, ob.last_checked_at),
           coalesce(cb.pending_claims, ob.pending_claims, 0),
           coalesce(cb.open_conflicts, ob.open_conflicts, 0),
           coalesce(cb.duplicate_count, ob.duplicate_count, 0),
           t.priority, t.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = t.subject_type and ra.subject_id = t.subject_id and ra.released_at is null limit 1),
           t.id, t.version
      from review_tasks t
      left join (
        select c.id, coalesce(c.extracted->'title'->>'value', c.original_url) as title,
               c.extracted->'providerName'->>'value' as provider_name,
               s.id as source_id, s.name as source_name, s.category as source_type,
               s.country_code, null::text as category_slug,
               s.last_success_at as last_checked_at, 0 as pending_claims,
               0 as open_conflicts,
               (select count(*)::int from discovery_candidate_matches m
                 where m.candidate_id = c.id and m.status = 'pending_review') as duplicate_count
          from discovery_candidates c join discovery_sources s on s.id = c.source_id
      ) cb on t.subject_type = 'candidate' and cb.id = t.subject_id
      left join (
        select o.id, o.title, p.official_name as provider_name,
               (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
                 order by c.first_seen_at desc limit 1) as source_id,
               (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
                 order by src.created_at desc limit 1) as source_name,
               (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
                 order by src.created_at desc limit 1) as source_type,
               (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
                 order by oc.country_code limit 1) as country_code,
               (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
                 order by cat.category_slug limit 1) as category_slug,
               o.last_source_checked_at as last_checked_at,
               (select count(*)::int from opportunity_evidence e where e.opportunity_id = o.id and e.status = 'pending') as pending_claims,
               (select count(*)::int from claim_conflicts cc where cc.opportunity_id = o.id and cc.status = 'open') as open_conflicts,
               (select count(*)::int from discovery_candidate_matches m
                 where m.matched_opportunity_id = o.id and m.status = 'pending_review') as duplicate_count
          from opportunities o join funding_providers p on p.id = o.provider_id
      ) ob on t.subject_type = 'opportunity' and ob.id = t.subject_id
     where t.task_type in ('recheck', 'reverification', 'source_unavailable')
       and t.status in ('open', 'in_progress')

    union all

    select 'expired', 'opportunity', o.id, o.title, p.official_name,
           (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
             order by c.first_seen_at desc limit 1),
           (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
             order by oc.country_code limit 1),
           (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
             order by cat.category_slug limit 1),
           o.created_at, o.last_source_checked_at, 0, 0, 0, 2, o.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'opportunity' and ra.subject_id = o.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where o.status = 'expired'

    union all

    select 'withdrawn', 'opportunity', o.id, o.title, p.official_name,
           (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
             order by c.first_seen_at desc limit 1),
           (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
             order by oc.country_code limit 1),
           (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
             order by cat.category_slug limit 1),
           o.created_at, o.last_source_checked_at, 0, 0, 0, 1, o.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'opportunity' and ra.subject_id = o.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where o.status = 'withdrawn'

    union all

    select 'reconsideration', 'opportunity', o.id, o.title, p.official_name,
           (select c.source_id from discovery_candidates c where c.opportunity_id = o.id
             order by c.first_seen_at desc limit 1),
           (select src.source_title from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select src.source_type::text from opportunity_sources src where src.opportunity_id = o.id
             order by src.created_at desc limit 1),
           (select oc.country_code from opportunity_countries oc where oc.opportunity_id = o.id
             order by oc.country_code limit 1),
           (select cat.category_slug from opportunity_categories cat where cat.opportunity_id = o.id
             order by cat.category_slug limit 1),
           o.created_at, o.last_source_checked_at, 0, 0, 0, 3, o.status::text,
           (select ra.reviewer_user_id from review_assignments ra
             where ra.subject_type = 'opportunity' and ra.subject_id = o.id and ra.released_at is null limit 1),
           null::uuid, null::int
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where o.status = 'rejected'
  `;
}

function queueFiltersSql(filters: ReviewQueueFilters) {
  const conditions = [];
  if (filters.category) conditions.push(sql`q.category = ${filters.category}`);
  if (filters.status) conditions.push(sql`q.status = ${filters.status}`);
  if (filters.sourceId) conditions.push(sql`q.source_id = ${filters.sourceId}`);
  if (filters.countryCode) conditions.push(sql`q.country_code = ${filters.countryCode}`);
  if (filters.categorySlug)
    conditions.push(sql`q.category_slug = ${filters.categorySlug}`);
  if (filters.assignedReviewerId) {
    conditions.push(sql`q.assigned_reviewer_id = ${filters.assignedReviewerId}`);
  }
  if (filters.unassigned) conditions.push(sql`q.assigned_reviewer_id is null`);
  if (filters.olderThanDays !== undefined) {
    conditions.push(
      sql`q.discovered_at <= now() - (${filters.olderThanDays} * interval '1 day')`,
    );
  }
  if (filters.query) {
    const pattern = `%${escapeLike(filters.query.trim())}%`;
    conditions.push(
      sql`(q.title ilike ${pattern} or coalesce(q.provider_name, '') ilike ${pattern})`,
    );
  }
  return conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``;
}

export async function loadReviewQueue(
  db: Database,
  context: AccessContext,
  filters: ReviewQueueFilters = {},
): Promise<ReviewQueueRow[]> {
  requireSystemContext(context, ADMIN_OR_JOB);

  const limit = Math.min(Math.max(filters.limit ?? 25, 1), 100);
  const offset = Math.max(filters.offset ?? 0, 0);
  const where = queueFiltersSql(filters);

  const rows = await db.execute<{
    category: ReviewQueueCategory;
    subject_type: ReviewSubjectType;
    subject_id: string;
    title: string;
    provider_name: string | null;
    source_id: string | null;
    source_name: string | null;
    source_type: string | null;
    country_code: string | null;
    category_slug: string | null;
    discovered_at: Date;
    last_checked_at: Date | null;
    pending_claims: number;
    open_conflicts: number;
    duplicate_count: number;
    priority: number;
    status: string;
    assigned_reviewer_id: string | null;
    task_id: string | null;
    task_version: number | null;
  }>(sql`
    select * from (${queueSourceSql()}) q
    ${where}
    order by q.priority asc, q.discovered_at desc, q.subject_type asc, q.subject_id asc
    limit ${limit} offset ${offset}
  `);

  return rows.map((row) => ({
    category: row.category,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    title: row.title,
    providerName: row.provider_name,
    sourceId: row.source_id,
    sourceName: row.source_name,
    sourceType: row.source_type,
    countryCode: row.country_code,
    categorySlug: row.category_slug,
    discoveredAt: toDate(row.discovered_at) as Date,
    lastCheckedAt: toDate(row.last_checked_at),
    pendingClaims: Number(row.pending_claims),
    openConflicts: Number(row.open_conflicts),
    duplicateCount: Number(row.duplicate_count),
    priority: Number(row.priority),
    status: row.status,
    assignedReviewerId: row.assigned_reviewer_id,
    taskId: row.task_id,
    taskVersion: row.task_version === null ? null : Number(row.task_version),
  }));
}

export async function countReviewQueue(
  db: Database,
  context: AccessContext,
  filters: ReviewQueueFilters = {},
): Promise<Record<ReviewQueueCategory, number>> {
  requireSystemContext(context, ADMIN_OR_JOB);

  const where = queueFiltersSql(filters);
  const rows = await db.execute<{ category: ReviewQueueCategory; count: number }>(sql`
    select q.category, count(*)::int as count from (${queueSourceSql()}) q
    ${where}
    group by q.category
  `);

  const counts = Object.fromEntries(
    REVIEW_QUEUE_CATEGORIES.map((category) => [category, 0]),
  ) as Record<ReviewQueueCategory, number>;
  for (const row of rows) counts[row.category] = Number(row.count);
  return counts;
}

// ---------------------------------------------------------------------------
// Atomic lifecycle operations
// ---------------------------------------------------------------------------

/**
 * Moves a record through a review transition, its history row and its audit
 * event in one transaction. The caller has already checked the reviewer's
 * permission; the database still enforces that a human actor is recorded.
 */
export async function applyReviewTransition(
  db: Database,
  context: AccessContext,
  input: {
    opportunityId: string;
    toStatus: OpportunityStatus;
    reviewerUserId: string;
    reason: string;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, input.opportunityId))
      .for("update");

    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status === input.toStatus) {
      throw new AppError(`Opportunity is already ${input.toStatus}.`, {
        code: "CONFLICT",
      });
    }
    if (!isTransitionAllowed(current.status, input.toStatus)) {
      throw new AppError(
        `Cannot move an opportunity from ${current.status} to ${input.toStatus}.`,
        { code: "CONFLICT" },
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(opportunities)
      .set({
        status: input.toStatus,
        publishedAt:
          input.toStatus === "published"
            ? (current.publishedAt ?? now)
            : current.publishedAt,
        archivedAt: input.toStatus === "archived" ? (current.archivedAt ?? now) : null,
      })
      .where(eq(opportunities.id, current.id))
      .returning();

    if (!updated)
      throw new AppError("Opportunity update returned no row.", { code: "INTERNAL" });

    await tx.insert(opportunityStatusHistory).values({
      opportunityId: current.id,
      fromStatus: current.status,
      toStatus: input.toStatus,
      actorType: "user",
      actorUserId: input.reviewerUserId,
      reason: input.reason,
    });

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return updated;
  });
}

/**
 * Records a verification decision and moves the record to VERIFIED atomically.
 * The service has already validated the checklist against accepted evidence.
 */
export async function completeVerification(
  db: Database,
  context: AccessContext,
  input: {
    opportunityId: string;
    reviewerUserId: string;
    checklist: Record<string, unknown>;
    reason: string;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, input.opportunityId))
      .for("update");
    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status !== "pending_review") {
      throw new AppError("Only a record under review can be verified.", {
        code: "CONFLICT",
      });
    }

    const [verification] = await tx
      .insert(opportunityVerifications)
      .values({
        opportunityId: current.id,
        reviewerUserId: input.reviewerUserId,
        outcome: "verified",
        checklist: input.checklist,
        reason: input.reason,
      })
      .returning();
    if (!verification) {
      throw new AppError("Verification insert returned no row.", { code: "INTERNAL" });
    }

    const [updated] = await tx
      .update(opportunities)
      .set({ status: "verified" })
      .where(eq(opportunities.id, current.id))
      .returning();
    if (!updated)
      throw new AppError("Opportunity update returned no row.", { code: "INTERNAL" });

    await tx.insert(opportunityStatusHistory).values({
      opportunityId: current.id,
      fromStatus: current.status,
      toStatus: "verified",
      actorType: "user",
      actorUserId: input.reviewerUserId,
      reason: input.reason,
    });

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return { opportunity: updated, verification };
  });
}

/** Publishes a verified record. Publication is its own transaction and audit event. */
export async function publishVerifiedOpportunity(
  db: Database,
  context: AccessContext,
  input: {
    opportunityId: string;
    publisherUserId: string;
    reason: string;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, input.opportunityId))
      .for("update");
    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status !== "verified") {
      throw new AppError("Only a verified record can be published.", {
        code: "CONFLICT",
      });
    }
    if (current.mergedIntoOpportunityId) {
      throw new AppError("A merged record cannot be published.", { code: "CONFLICT" });
    }

    const now = new Date();
    const [updated] = await tx
      .update(opportunities)
      .set({ status: "published", publishedAt: current.publishedAt ?? now })
      .where(eq(opportunities.id, current.id))
      .returning();
    if (!updated)
      throw new AppError("Opportunity update returned no row.", { code: "INTERNAL" });

    await tx.insert(opportunityStatusHistory).values({
      opportunityId: current.id,
      fromStatus: current.status,
      toStatus: "published",
      actorType: "user",
      actorUserId: input.publisherUserId,
      reason: input.reason,
    });

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Review detail reads
// ---------------------------------------------------------------------------

export async function findCandidateForReview(
  db: Database,
  context: AccessContext,
  candidateId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const rows = await db.execute<{
    id: string;
    source_id: string;
    opportunity_id: string | null;
    original_url: string;
    canonical_url: string;
    http_status: number | null;
    content_sha256: string;
    extraction_method: string;
    extraction_status: string;
    evidence_excerpt: string | null;
    extracted: Record<string, unknown>;
    status: string;
    first_seen_at: Date;
    last_seen_at: Date;
    source_name: string;
    source_category: string;
    source_base_url: string;
    source_country: string | null;
    source_last_success_at: Date | null;
  }>(sql`
    select c.id, c.source_id, c.opportunity_id, c.original_url, c.canonical_url,
           c.http_status, c.content_sha256, c.extraction_method, c.extraction_status,
           c.evidence_excerpt, c.extracted, c.status, c.first_seen_at, c.last_seen_at,
           s.name as source_name, s.category as source_category,
           s.base_url as source_base_url, s.country_code as source_country,
           s.last_success_at as source_last_success_at
      from discovery_candidates c
      join discovery_sources s on s.id = c.source_id
     where c.id = ${candidateId}
     limit 1
  `);
  const row = rows[0];
  if (!row) return undefined;
  return {
    ...row,
    first_seen_at: toDate(row.first_seen_at) as Date,
    last_seen_at: toDate(row.last_seen_at) as Date,
    source_last_success_at: toDate(row.source_last_success_at),
  };
}

export async function listMatchesForCandidate(
  db: Database,
  context: AccessContext,
  candidateId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .execute<{
      id: string;
      candidate_id: string;
      matched_candidate_id: string | null;
      matched_opportunity_id: string | null;
      method: string;
      score_basis_points: number;
      evidence: Record<string, unknown>;
      status: string;
      detected_at: Date;
      resolved_at: Date | null;
      resolution_note: string | null;
      matched_title: string | null;
      matched_status: string | null;
    }>(
      sql`
    select m.id, m.candidate_id, m.matched_candidate_id, m.matched_opportunity_id,
           m.method, m.score_basis_points, m.evidence, m.status, m.detected_at,
           m.resolved_at, m.resolution_note,
           coalesce(mc.extracted->'title'->>'value', o.title) as matched_title,
           coalesce(mc.status, o.status) as matched_status
      from discovery_candidate_matches m
      left join discovery_candidates mc on mc.id = m.matched_candidate_id
      left join opportunities o on o.id = m.matched_opportunity_id
     where m.candidate_id = ${candidateId}
     order by m.detected_at desc
     limit 50
  `,
    )
    .then((rows) =>
      rows.map((row) => ({
        ...row,
        detected_at: toDate(row.detected_at) as Date,
        resolved_at: toDate(row.resolved_at),
      })),
    );
}

export async function listMatchesForOpportunity(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .execute<{
      id: string;
      candidate_id: string;
      matched_opportunity_id: string;
      method: string;
      score_basis_points: number;
      evidence: Record<string, unknown>;
      status: string;
      detected_at: Date;
      resolution_note: string | null;
      candidate_title: string | null;
      candidate_opportunity_id: string | null;
    }>(
      sql`
    select m.id, m.candidate_id, m.matched_opportunity_id, m.method,
           m.score_basis_points, m.evidence, m.status, m.detected_at, m.resolution_note,
           coalesce(c.extracted->'title'->>'value', c.original_url) as candidate_title,
           c.opportunity_id as candidate_opportunity_id
      from discovery_candidate_matches m
      join discovery_candidates c on c.id = m.candidate_id
     where m.matched_opportunity_id = ${opportunityId}
     order by m.detected_at desc
     limit 50
  `,
    )
    .then((rows) =>
      rows.map((row) => ({ ...row, detected_at: toDate(row.detected_at) as Date })),
    );
}

export async function findOpportunityForReview(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const rows = await db.execute<{
    id: string;
    slug: string;
    title: string;
    summary: string;
    description: string;
    status: string;
    opportunity_type: string;
    provider_id: string;
    provider_name: string;
    provider_status: string;
    provider_verification_status: string;
    closes_at: Date | null;
    opens_at: Date | null;
    rolling_deadline: boolean;
    last_source_checked_at: Date | null;
    published_at: Date | null;
    merged_into_opportunity_id: string | null;
    funding_min_minor: number | null;
    funding_max_minor: number | null;
    fixed_award_minor: number | null;
    currency_code: string | null;
    funding_structure: string | null;
    financial_instrument: string | null;
    geographic_scope: string;
    geographic_restrictions: string | null;
    application_url: string | null;
    information_url: string | null;
    application_instructions: string | null;
    created_at: Date;
    updated_at: Date;
  }>(sql`
    select o.id, o.slug, o.title, o.summary, o.description, o.status, o.opportunity_type,
           o.provider_id, p.official_name as provider_name, p.status as provider_status,
           p.verification_status as provider_verification_status,
           o.closes_at, o.opens_at, o.rolling_deadline, o.last_source_checked_at,
           o.published_at, o.merged_into_opportunity_id, o.funding_min_minor,
           o.funding_max_minor, o.fixed_award_minor, o.currency_code, o.funding_structure,
           o.financial_instrument, o.geographic_scope, o.geographic_restrictions,
           o.application_url,
           o.information_url, o.application_instructions, o.created_at, o.updated_at
      from opportunities o
      join funding_providers p on p.id = o.provider_id
     where o.id = ${opportunityId}
     limit 1
  `);
  const row = rows[0];
  if (!row) return undefined;
  return {
    ...row,
    closes_at: toDate(row.closes_at),
    opens_at: toDate(row.opens_at),
    last_source_checked_at: toDate(row.last_source_checked_at),
    published_at: toDate(row.published_at),
    created_at: toDate(row.created_at) as Date,
    updated_at: toDate(row.updated_at) as Date,
  };
}

export async function listVerifications(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(opportunityVerifications)
    .where(eq(opportunityVerifications.opportunityId, opportunityId))
    .orderBy(desc(opportunityVerifications.createdAt));
}

export async function listReviewerDirectory(db: Database, context: AccessContext) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select({
      userId: reviewers.userId,
      status: reviewers.status,
      grantedAt: reviewers.grantedAt,
      email: users.email,
      displayName: users.displayName,
    })
    .from(reviewers)
    .innerJoin(users, eq(users.id, reviewers.userId))
    .orderBy(asc(users.email));
}

export async function listEvidenceDecisionsForOpportunity(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .execute<{
      id: string;
      evidence_id: string;
      reviewer_user_id: string;
      decision: string;
      reason: string;
      notes: string | null;
      created_at: Date;
    }>(
      sql`
    select d.id, d.evidence_id, d.reviewer_user_id, d.decision, d.reason, d.notes, d.created_at
      from evidence_decisions d
      join opportunity_evidence e on e.id = d.evidence_id
     where e.opportunity_id = ${opportunityId}
     order by d.created_at desc
     limit 500
  `,
    )
    .then((rows) =>
      rows.map((row) => ({ ...row, created_at: toDate(row.created_at) as Date })),
    );
}

export async function listConflicts(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .select()
    .from(claimConflicts)
    .where(eq(claimConflicts.opportunityId, opportunityId))
    .orderBy(desc(claimConflicts.createdAt));
}

export async function findCandidateById(
  db: Database,
  context: AccessContext,
  candidateId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(discoveryCandidates)
    .where(eq(discoveryCandidates.id, candidateId));
  return row;
}

export async function setCandidateReviewStatus(
  db: Database,
  context: AccessContext,
  input: {
    candidateId: string;
    status: "new" | "duplicate" | "related" | "ignored" | "ingested";
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .update(discoveryCandidates)
    .set({ status: input.status })
    .where(eq(discoveryCandidates.id, input.candidateId))
    .returning();
  if (!row) throw new AppError("Candidate not found.", { code: "NOT_FOUND" });
  return row;
}

/**
 * Demotes a record because its source changed materially. The previous state is
 * preserved in the history, accepted claims are marked for recheck, and the
 * change is written in the same transaction as the status move.
 */
export async function demoteForMaterialChange(
  db: Database,
  context: AccessContext,
  input: {
    opportunityId: string;
    claims: readonly EvidenceClaim[];
    reason: string;
    audit?: RecordAuditEventInput;
  },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, input.opportunityId))
      .for("update");
    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });

    const target: OpportunityStatus | null =
      current.status === "published"
        ? "suspended"
        : current.status === "verified"
          ? "pending_review"
          : null;

    if (target) {
      const [updated] = await tx
        .update(opportunities)
        .set({ status: target })
        .where(eq(opportunities.id, current.id))
        .returning();
      if (!updated) {
        throw new AppError("Demotion update returned no row.", { code: "INTERNAL" });
      }
      await tx.insert(opportunityStatusHistory).values({
        opportunityId: current.id,
        fromStatus: current.status,
        toStatus: target,
        actorType: "system",
        reason: input.reason,
      });
    }

    if (input.claims.length > 0) {
      await tx
        .update(opportunityEvidence)
        .set({ status: "requires_recheck" })
        .where(
          and(
            eq(opportunityEvidence.opportunityId, current.id),
            eq(opportunityEvidence.status, "accepted"),
            inArray(opportunityEvidence.claim, input.claims),
          ),
        );
    }

    if (input.audit) await tx.insert(auditEvents).values(auditValues(input.audit));
    return {
      opportunityId: current.id,
      previousStatus: current.status,
      status: target ?? current.status,
    };
  });
}

export async function listSourcesDueForRecheck(
  db: Database,
  context: AccessContext,
  input: { overdueDays: number; limit?: number },
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  return db
    .execute<{
      source_id: string;
      opportunity_id: string;
      opportunity_status: string;
      source_status: string;
      last_checked_at: Date;
    }>(
      sql`
    select s.id as source_id, s.opportunity_id, o.status as opportunity_status,
           s.status::text as source_status, s.last_checked_at
      from opportunity_sources s
      join opportunities o on o.id = s.opportunity_id
     where o.status in ('verified', 'published', 'suspended')
       and (s.status = 'unreachable'
            or s.last_checked_at <= now() - (${input.overdueDays} * interval '1 day'))
     order by s.last_checked_at asc
     limit ${input.limit ?? 200}
  `,
    )
    .then((rows) =>
      rows.map((row) => ({
        ...row,
        last_checked_at: toDate(row.last_checked_at) as Date,
      })),
    );
}

export async function findOpportunityStatus(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select({ status: opportunities.status, updatedAt: opportunities.updatedAt })
    .from(opportunities)
    .where(eq(opportunities.id, opportunityId));
  return row;
}

export async function findEvidenceById(
  db: Database,
  context: AccessContext,
  evidenceId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(opportunityEvidence)
    .where(eq(opportunityEvidence.id, evidenceId));
  return row;
}

export async function findConflictById(
  db: Database,
  context: AccessContext,
  conflictId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(claimConflicts)
    .where(eq(claimConflicts.id, conflictId));
  return row;
}

export async function findMatchById(
  db: Database,
  context: AccessContext,
  matchId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const [row] = await db
    .select()
    .from(discoveryCandidateMatches)
    .where(eq(discoveryCandidateMatches.id, matchId));
  return row;
}

/**
 * Where a draft came from. Returns the most recent candidate that produced this
 * record, with the run and connector that retrieved it, so a reviewer can trace
 * a value back to a specific execution rather than to "the crawler".
 */
export async function findDiscoveryProvenance(
  db: Database,
  context: AccessContext,
  opportunityId: string,
) {
  requireSystemContext(context, ADMIN_OR_JOB);

  const rows = await db
    .select({
      candidateId: discoveryCandidates.id,
      originalUrl: discoveryCandidates.originalUrl,
      canonicalUrl: discoveryCandidates.canonicalUrl,
      retrievedAt: discoveryCandidates.retrievedAt,
      httpStatus: discoveryCandidates.httpStatus,
      contentSha256: discoveryCandidates.contentSha256,
      runId: discoveryRuns.id,
      trigger: discoveryRuns.trigger,
      status: discoveryRuns.status,
      startedAt: discoveryRuns.startedAt,
      connectorId: discoveryRuns.connectorId,
      connectorVersion: discoveryRuns.connectorVersion,
      sourceId: discoverySources.id,
      sourceName: discoverySources.name,
      sourceSlug: discoverySources.slug,
    })
    .from(discoveryCandidates)
    .innerJoin(discoveryRuns, eq(discoveryCandidates.runId, discoveryRuns.id))
    .innerJoin(discoverySources, eq(discoveryCandidates.sourceId, discoverySources.id))
    .where(eq(discoveryCandidates.opportunityId, opportunityId))
    .orderBy(desc(discoveryCandidates.lastSeenAt))
    .limit(5);

  return rows;
}
