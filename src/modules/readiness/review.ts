import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  eligibilityProfiles,
  organisations,
  readinessRequirementClaims,
  users,
  type ReadinessClaimDecision,
} from "@/modules/database/schema";
import { requireReviewer } from "@/modules/review/authorisation";

/**
 * Readiness claim review.
 *
 * An applicant's claim is a statement, not evidence. A reviewer can approve it,
 * reject it, or ask for clarification, and the decision is recorded with a
 * reason and an audit event. The applicant's own `status` column is never
 * rewritten: the decision lives in separate columns, so "claimed" and
 * "reviewed" stay distinguishable.
 */

const MIN_NOTE = 10;
const MAX_NOTE = 2_000;

export interface ReadinessClaimReviewItem {
  readonly claimId: string;
  readonly profileId: string;
  readonly requirementCode: string;
  readonly claimStatus: string;
  readonly claimNote: string | null;
  readonly claimedAt: string;
  readonly decision: ReadinessClaimDecision | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
  readonly applicant: {
    readonly userId: string | null;
    readonly email: string | null;
    readonly displayName: string | null;
  };
  readonly organisation: { readonly id: string; readonly name: string } | null;
}

export interface ReadinessReviewFilters {
  readonly pendingOnly?: boolean | undefined;
  readonly limit?: number | undefined;
}

export async function listReadinessClaimsForReview(
  db: Database,
  actor: Actor,
  filters: ReadinessReviewFilters = {},
): Promise<ReadinessClaimReviewItem[]> {
  await requireReviewer(db, actor, "readiness.review");
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);

  const conditions =
    filters.pendingOnly === false ? [] : [isNull(readinessRequirementClaims.decision)];

  const rows = await db
    .select({
      claim: readinessRequirementClaims,
      profile: eligibilityProfiles,
      userEmail: users.email,
      userDisplayName: users.displayName,
      organisationId: organisations.id,
      organisationName: organisations.displayName,
    })
    .from(readinessRequirementClaims)
    .innerJoin(
      eligibilityProfiles,
      eq(eligibilityProfiles.id, readinessRequirementClaims.profileId),
    )
    .leftJoin(users, eq(users.id, eligibilityProfiles.userId))
    .leftJoin(organisations, eq(organisations.id, eligibilityProfiles.organisationId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(readinessRequirementClaims.updatedAt))
    .limit(limit);

  return rows.map((row) => ({
    claimId: row.claim.id,
    profileId: row.claim.profileId,
    requirementCode: row.claim.requirementCode,
    claimStatus: row.claim.status,
    claimNote: row.claim.note,
    claimedAt: row.claim.createdAt.toISOString(),
    decision: row.claim.decision,
    decidedAt: row.claim.decidedAt?.toISOString() ?? null,
    decisionNote: row.claim.decisionNote,
    applicant: {
      userId: row.profile.userId,
      email: row.userEmail,
      displayName: row.userDisplayName,
    },
    organisation:
      row.organisationId && row.organisationName
        ? { id: row.organisationId, name: row.organisationName }
        : null,
  }));
}

export interface ReadinessDecisionInput {
  readonly claimId: string;
  readonly decision: ReadinessClaimDecision;
  readonly note: string;
}

export interface ReadinessDecisionResult {
  readonly claimId: string;
  readonly decision: ReadinessClaimDecision;
  readonly decidedAt: string;
}

const DECISIONS: readonly ReadinessClaimDecision[] = [
  "approved",
  "rejected",
  "clarification_requested",
];

export async function recordReadinessClaimDecision(
  db: Database,
  actor: Actor,
  input: ReadinessDecisionInput,
): Promise<ReadinessDecisionResult> {
  await requireReviewer(db, actor, "readiness.review");

  if (!DECISIONS.includes(input.decision)) {
    throw new AppError("Choose a valid decision.", { code: "BAD_REQUEST" });
  }
  const note = input.note.trim();
  if (note.length < MIN_NOTE) {
    throw new AppError("Record a reason for the decision.", { code: "BAD_REQUEST" });
  }
  if (note.length > MAX_NOTE) {
    throw new AppError("That note is too long.", { code: "BAD_REQUEST" });
  }

  const [row] = await db
    .select({
      claim: readinessRequirementClaims,
      profile: eligibilityProfiles,
    })
    .from(readinessRequirementClaims)
    .innerJoin(
      eligibilityProfiles,
      eq(eligibilityProfiles.id, readinessRequirementClaims.profileId),
    )
    .where(eq(readinessRequirementClaims.id, input.claimId))
    .limit(1);
  if (!row) throw new AppError("Claim not found.", { code: "NOT_FOUND" });

  // Independence: nobody reviews their own claim, including an administrator
  // who also happens to be the applicant.
  if (row.profile.userId && row.profile.userId === actor.userId) {
    throw new AppError("You cannot review your own claim.", { code: "FORBIDDEN" });
  }

  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [claim] = await tx
      .update(readinessRequirementClaims)
      .set({
        decision: input.decision,
        decidedByUserId: actor.userId,
        decidedAt: now,
        decisionNote: note,
        updatedAt: now,
      })
      .where(
        and(
          eq(readinessRequirementClaims.id, input.claimId),
          sql`${readinessRequirementClaims.decision} is null`,
        ),
      )
      .returning();
    if (!claim) {
      throw new AppError("That claim has already been decided.", { code: "CONFLICT" });
    }

    await recordAuditEvent(tx, {
      eventType: "readiness.claim_decided",
      entityType: "readiness_claim",
      entityId: claim.id,
      organisationId: row.profile.organisationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: {
        profileId: row.profile.id,
        requirementCode: claim.requirementCode,
        decision: input.decision,
      },
    });
    return claim;
  });

  return {
    claimId: updated.id,
    decision: input.decision,
    decidedAt: now.toISOString(),
  };
}
