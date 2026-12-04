import "server-only";

import { desc, eq, inArray } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  applications,
  applicationAwards,
  applicationStatusHistory,
  fundingProviders,
  opportunities,
  type ApplicationStatus,
} from "@/modules/database/schema";
import { requireReviewer } from "@/modules/review/authorisation";

import {
  assertTransitionOrConflict,
  REVIEW_DECISION_TARGETS,
  type ReviewDecision,
} from "./lifecycle";
import { buildWorkspace, type ApplicationWorkspace } from "./service";

/**
 * Reviewer decisions on applications.
 *
 * A reviewer records what the funder told them. The decision is stored with the
 * reviewer's own words, and the audit trail names the account that recorded it.
 * Nothing here changes the opportunity record, and nothing is published.
 */

const MIN_REASON = 3;
const MAX_REASON = 2_000;

export interface ReviewDecisionInput {
  readonly applicationId: string;
  readonly decision: ReviewDecision;
  readonly reason: string;
}

export async function recordReviewDecision(
  db: Database,
  actor: Actor,
  input: ReviewDecisionInput,
): Promise<{ readonly status: ApplicationStatus }> {
  await requireReviewer(db, actor, "application.review");

  const reason = input.reason.trim();
  if (reason.length < MIN_REASON) {
    throw new AppError("Record what the funder said.", { code: "BAD_REQUEST" });
  }
  if (reason.length > MAX_REASON) {
    throw new AppError("That note is too long.", { code: "BAD_REQUEST" });
  }

  const [application] = await db
    .select()
    .from(applications)
    .where(eq(applications.id, input.applicationId))
    .limit(1);
  if (!application) throw new AppError("Not found.", { code: "NOT_FOUND" });

  const target = REVIEW_DECISION_TARGETS[input.decision];
  assertTransitionOrConflict(application.status, target, "reviewer");

  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(applications)
      .set({
        status: target,
        // A decision implies the applicant submitted; keep the column honest.
        submittedAt: application.submittedAt ?? now,
        updatedAt: now,
      })
      .where(eq(applications.id, input.applicationId))
      .returning();
    if (!row) throw new AppError("Application not found.", { code: "NOT_FOUND" });

    await tx.insert(applicationStatusHistory).values({
      applicationId: input.applicationId,
      fromStatus: application.status,
      toStatus: target,
      actorType: "user",
      actorUserId: actor.userId,
      actorCapability: "reviewer",
      note: `${input.decision}: ${reason}`,
    });

    await recordAuditEvent(tx, {
      eventType: "application.review_decision",
      entityType: "application",
      entityId: input.applicationId,
      organisationId: application.ownerOrganisationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { decision: input.decision, from: application.status, to: target },
    });

    return row;
  });

  return { status: updated.status };
}

export async function getApplicationForReview(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<ApplicationWorkspace> {
  await requireReviewer(db, actor, "application.review");
  const [application] = await db
    .select()
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);
  if (!application) throw new AppError("Not found.", { code: "NOT_FOUND" });
  return buildWorkspace(db, application);
}

/** Marks an award the applicant recorded as checked by a reviewer. */
export async function reviewAward(
  db: Database,
  actor: Actor,
  input: { readonly applicationId: string; readonly evidenceNote: string },
): Promise<void> {
  await requireReviewer(db, actor, "application.review");
  const evidenceNote = input.evidenceNote.trim();
  if (evidenceNote === "") {
    throw new AppError("Describe what you checked.", { code: "BAD_REQUEST" });
  }

  const [award] = await db
    .select()
    .from(applicationAwards)
    .where(eq(applicationAwards.applicationId, input.applicationId))
    .limit(1);
  if (!award)
    throw new AppError("No award is recorded for this application.", {
      code: "NOT_FOUND",
    });
  if (award.verificationStatus === "reviewed") {
    throw new AppError("This award has already been reviewed.", { code: "CONFLICT" });
  }

  const [awardApplication] = await db
    .select({ ownerOrganisationId: applications.ownerOrganisationId })
    .from(applications)
    .where(eq(applications.id, input.applicationId))
    .limit(1);

  await db
    .update(applicationAwards)
    .set({
      verificationStatus: "reviewed",
      reviewedByUserId: actor.userId,
      reviewedAt: new Date(),
      evidenceNote: `${award.evidenceNote}\nReviewed: ${evidenceNote}`,
      updatedAt: new Date(),
    })
    .where(eq(applicationAwards.id, award.id));

  await recordAuditEvent(db, {
    eventType: "application.award_reviewed",
    entityType: "application",
    entityId: input.applicationId,
    organisationId: awardApplication?.ownerOrganisationId ?? null,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { awardId: award.id },
  });
}

const REVIEW_QUEUE_STATUSES: readonly ApplicationStatus[] = [
  "submitted",
  "acknowledged",
  "under_review",
  "additional_information_requested",
  "interview_or_assessment",
  "offer_received",
];

export interface ReviewQueueEntry {
  readonly id: string;
  readonly status: ApplicationStatus;
  readonly updatedAt: Date;
  readonly opportunityTitle: string;
  readonly providerName: string;
}

export async function listApplicationsForReview(
  db: Database,
  actor: Actor,
  limit = 50,
): Promise<readonly ReviewQueueEntry[]> {
  await requireReviewer(db, actor, "application.review");

  const rows = await db
    .select({
      id: applications.id,
      status: applications.status,
      updatedAt: applications.updatedAt,
      opportunityTitle: opportunities.title,
      providerName: fundingProviders.displayName,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(inArray(applications.status, REVIEW_QUEUE_STATUSES))
    .orderBy(desc(applications.updatedAt))
    .limit(Math.min(limit, 200));

  return rows;
}
