"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { resolveTask } from "@/modules/database/repositories/review";
import { requireAnyReviewerPermission } from "@/modules/review/authorisation";
import {
  assignReview,
  releaseReview,
  recordCandidateDecision,
} from "@/modules/review/assignment";
import { resolveDuplicate } from "@/modules/review/duplicates";
import {
  decideEvidence,
  detectConflicts,
  resolveConflict,
} from "@/modules/review/evidence";
import { recordSourceCheck } from "@/modules/review/freshness";
import {
  archiveOpportunityAsReviewer,
  publishOpportunity,
  rejectOpportunity,
  returnOpportunityToDraft,
  verifyOpportunity,
  withdrawOpportunity,
} from "@/modules/review/verification";
import { CHECKLIST_KEYS } from "@/modules/review/verification";
import type {
  ClaimConflictResolution,
  DuplicateDecision,
  EvidenceDecision,
  ReviewDecisionKind,
  ReviewSubjectType,
} from "@/modules/database/schema";

/**
 * Review server actions.
 *
 * Every action resolves the actor from the session, then delegates to a service
 * that checks the reviewer grant and the specific permission. A crafted POST
 * cannot skip those checks, because the services never trust the form.
 */

function value(form: FormData, name: string): string {
  const raw = form.get(name);
  return typeof raw === "string" ? raw.trim() : "";
}

async function actorOrRedirect(next: string) {
  const actor = await getActor();
  if (!actor) redirect(`/login?next=${encodeURIComponent(next)}`);
  return actor;
}

function back(path: string, key: "notice" | "error", message: string): never {
  redirect(`${path}?${key}=${encodeURIComponent(message)}`);
}

function messageOf(error: unknown): string {
  if (error instanceof AppError) {
    const problems = error.details?.problems;
    if (Array.isArray(problems) && problems.length > 0) {
      return `${error.message} ${problems.join(" ")}`;
    }
    return error.message;
  }
  return "Something went wrong. Nothing was changed.";
}

async function run(
  path: string,
  success: string,
  operation: () => Promise<unknown>,
): Promise<never> {
  try {
    await operation();
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  revalidatePath("/review");
  back(path, "notice", success);
}

export async function assignSelfAction(form: FormData): Promise<void> {
  const subjectType = value(form, "subjectType") as ReviewSubjectType;
  const subjectId = value(form, "subjectId");
  const path = `/review/${subjectType}/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Assigned to you.", () =>
    assignReview(getDatabase(), actor, { subjectType, subjectId }),
  );
}

export async function releaseAction(form: FormData): Promise<void> {
  const subjectType = value(form, "subjectType") as ReviewSubjectType;
  const subjectId = value(form, "subjectId");
  const path = `/review/${subjectType}/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Released back to the queue.", () =>
    releaseReview(getDatabase(), actor, {
      subjectType,
      subjectId,
      reason: value(form, "reason") || "Released by the assigned reviewer.",
    }),
  );
}

export async function evidenceDecisionAction(form: FormData): Promise<void> {
  const subjectType = value(form, "subjectType") as ReviewSubjectType;
  const subjectId = value(form, "subjectId");
  const path = `/review/${subjectType}/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Evidence decision recorded.", () =>
    decideEvidence(getDatabase(), actor, {
      evidenceId: value(form, "evidenceId"),
      decision: value(form, "decision") as EvidenceDecision,
      reason: value(form, "reason"),
      notes: value(form, "notes") || null,
    }),
  );
}

export async function detectConflictsAction(form: FormData): Promise<void> {
  const subjectId = value(form, "subjectId");
  const path = `/review/opportunity/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Claims compared.", async () => {
    const result = await detectConflicts(getDatabase(), actor, subjectId);
    return result;
  });
}

export async function resolveConflictAction(form: FormData): Promise<void> {
  const subjectId = value(form, "subjectId");
  const path = `/review/opportunity/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Conflict resolved.", () =>
    resolveConflict(getDatabase(), actor, {
      conflictId: value(form, "conflictId"),
      resolution: value(form, "resolution") as ClaimConflictResolution,
      note: value(form, "note"),
    }),
  );
}

export async function resolveDuplicateAction(form: FormData): Promise<void> {
  const subjectType = value(form, "subjectType") as ReviewSubjectType;
  const subjectId = value(form, "subjectId");
  const path = `/review/${subjectType}/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Duplicate decision recorded.", () =>
    resolveDuplicate(getDatabase(), actor, {
      matchId: value(form, "matchId"),
      decision: value(form, "decision") as DuplicateDecision,
      canonicalOpportunityId: value(form, "canonicalOpportunityId") || null,
      reason: value(form, "reason"),
    }),
  );
}

export async function verifyAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);

  const items = CHECKLIST_KEYS.map((key) => ({
    key,
    status: value(form, `item.${key}.status`) || "failed",
    evidenceId: value(form, `item.${key}.evidenceId`) || null,
    note: value(form, `item.${key}.note`) || null,
  }));

  await run(path, "Verification recorded.", () =>
    verifyOpportunity(getDatabase(), actor, {
      opportunityId,
      checklist: { items },
      reason: value(form, "reason"),
      expectedUpdatedAt: value(form, "expectedUpdatedAt") || undefined,
    }),
  );
}

export async function publishAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Published to the public catalogue.", () =>
    publishOpportunity(getDatabase(), actor, {
      opportunityId,
      reason: value(form, "reason"),
      expectedUpdatedAt: value(form, "expectedUpdatedAt") || undefined,
    }),
  );
}

export async function rejectAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Record rejected.", () =>
    rejectOpportunity(getDatabase(), actor, {
      opportunityId,
      reason: value(form, "reason"),
    }),
  );
}

export async function withdrawAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Record withdrawn.", () =>
    withdrawOpportunity(getDatabase(), actor, {
      opportunityId,
      reason: value(form, "reason"),
    }),
  );
}

export async function archiveAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Record archived.", () =>
    archiveOpportunityAsReviewer(getDatabase(), actor, {
      opportunityId,
      reason: value(form, "reason"),
    }),
  );
}

export async function returnToDraftAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Returned to draft.", () =>
    returnOpportunityToDraft(getDatabase(), actor, {
      opportunityId,
      reason: value(form, "reason"),
    }),
  );
}

export async function candidateDecisionAction(form: FormData): Promise<void> {
  const candidateId = value(form, "candidateId");
  const path = `/review/candidate/${candidateId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Candidate decision recorded.", () =>
    recordCandidateDecision(getDatabase(), actor, {
      candidateId,
      decision: value(form, "decision") as ReviewDecisionKind,
      reason: value(form, "reason"),
      notes: value(form, "notes") || null,
    }),
  );
}

export async function resolveTaskAction(form: FormData): Promise<void> {
  const subjectType = value(form, "subjectType") as ReviewSubjectType;
  const subjectId = value(form, "subjectId");
  const path = `/review/${subjectType}/${subjectId}`;
  const actor = await actorOrRedirect(path);
  await run(path, "Task closed.", async () => {
    const reviewer = await requireAnyReviewerPermission(getDatabase(), actor, [
      "review_candidate.edit",
      "review_evidence.accept",
      "review_source.recheck",
    ]);
    await resolveTask(getDatabase(), systemContext("admin_console"), {
      taskId: value(form, "taskId"),
      expectedVersion: Number(value(form, "version")),
      status: value(form, "status") === "dismissed" ? "dismissed" : "resolved",
      resolvedByUserId: reviewer.userId,
      note: value(form, "note"),
      audit: {
        eventType: "review.task_closed",
        entityType: subjectType,
        entityId: subjectId,
        actorType: "user",
        actorUserId: reviewer.userId,
        metadata: { taskId: value(form, "taskId") },
      },
    });
  });
}

export async function sourceCheckAction(form: FormData): Promise<void> {
  const opportunityId = value(form, "opportunityId");
  const path = `/review/opportunity/${opportunityId}`;
  const actor = await actorOrRedirect(path);
  const httpStatusRaw = value(form, "httpStatus");
  await run(path, "Source check recorded.", () =>
    recordSourceCheck(getDatabase(), actor, {
      sourceId: value(form, "sourceId"),
      outcome: value(form, "outcome") as "ok" | "changed" | "unreachable",
      httpStatus: httpStatusRaw ? Number(httpStatusRaw) : null,
      note: value(form, "note") || null,
    }),
  );
}
