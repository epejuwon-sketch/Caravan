import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import * as repo from "@/modules/database/repositories/review";
import type {
  EvidenceClaim,
  OpportunityEvidence,
  VerificationItem,
} from "@/modules/database/schema";
import { requireReviewer } from "./authorisation";
import { FRESHNESS_OVERDUE_DAYS, requireReason } from "./shared";

const INTERNAL = systemContext("admin_console");

/** Claims that can support each checklist item. */
export const ITEM_CLAIMS: Record<VerificationItem, readonly EvidenceClaim[]> = {
  provider_identity: ["provider_identity"],
  programme_identity: ["programme_purpose"],
  official_evidence: ["programme_purpose", "provider_identity"],
  instrument: ["financial_instrument"],
  funding: ["award_amount"],
  eligibility: ["applicant_category", "business_registration", "eligible_countries"],
  geography: ["eligible_countries", "geographic_scope"],
  dates: ["deadline", "opening_date"],
  application: ["application_url"],
  application_method: ["application_method"],
  availability: ["availability"],
  freshness: ["availability"],
};

/** Human labels. The wording states what was checked, never that it is true. */
export const ITEM_LABELS: Record<VerificationItem, string> = {
  provider_identity: "Publisher identity",
  programme_identity: "Programme identity",
  official_evidence: "Official programme evidence",
  instrument: "Financial instrument",
  funding: "Funding amount and currency",
  eligibility: "Applicant eligibility",
  geography: "Geographic scope",
  dates: "Opening and closing dates",
  application: "Application destination",
  application_method: "Required application method",
  availability: "Current programme status",
  freshness: "Evidence freshness",
};

/** Items that cannot be waived: a record without these is not verifiable. */
export const REQUIRED_ITEMS: readonly VerificationItem[] = [
  "provider_identity",
  "programme_identity",
  "availability",
];

export const CHECKLIST_KEYS = Object.keys(ITEM_CLAIMS) as VerificationItem[];

/**
 * Keys a verification must assess. This is the mandatory set from P08 and is
 * deliberately unchanged: widening it mid-programme would alter the agreed
 * verification policy. The newer checks are recorded when a reviewer assesses
 * them, and a `satisfied` verdict still needs accepted evidence of the right
 * kind.
 */
export const REQUIRED_CHECKLIST_KEYS: readonly VerificationItem[] = [
  "provider_identity",
  "programme_identity",
  "funding",
  "eligibility",
  "dates",
  "application",
  "availability",
];

export const checklistSchema = z.object({
  items: z
    .array(
      z.object({
        key: z.enum([
          "provider_identity",
          "programme_identity",
          "official_evidence",
          "instrument",
          "funding",
          "eligibility",
          "geography",
          "dates",
          "application",
          "application_method",
          "availability",
          "freshness",
        ]),
        status: z.enum(["satisfied", "not_applicable", "failed"]),
        evidenceId: z.string().uuid().nullish(),
        note: z.string().trim().max(500).nullish(),
      }),
    )
    .max(20),
});

export type ChecklistInput = z.infer<typeof checklistSchema>;

export interface ChecklistContext {
  readonly opportunityId: string;
  readonly lastSourceCheckedAt: Date | null;
  readonly evidence: readonly OpportunityEvidence[];
  readonly now?: Date;
}

export interface ChecklistResult {
  readonly ok: boolean;
  readonly problems: readonly string[];
}

/**
 * Validates a verification checklist against the evidence that actually exists.
 * A "satisfied" item needs an accepted claim of the right kind; an item the
 * source genuinely does not state can be waived with a written reason, except
 * for the three items that make a record identifiable and current.
 */
export function evaluateChecklist(
  input: ChecklistInput,
  context: ChecklistContext,
): ChecklistResult {
  const problems: string[] = [];
  const seen = new Set<string>();
  const now = context.now ?? new Date();

  for (const item of input.items) {
    if (seen.has(item.key)) problems.push(`${item.key} appears more than once.`);
    seen.add(item.key);
  }
  for (const key of REQUIRED_CHECKLIST_KEYS) {
    if (!seen.has(key)) problems.push(`${key} has not been assessed.`);
  }

  for (const item of input.items) {
    if (item.status === "failed") {
      problems.push(`${item.key} failed its check.`);
      continue;
    }

    if (item.status === "not_applicable") {
      if (REQUIRED_ITEMS.includes(item.key)) {
        problems.push(`${item.key} cannot be waived.`);
      }
      if (!item.note || item.note.trim().length < 10) {
        problems.push(`${item.key} needs a written reason for being waived.`);
      }
      continue;
    }

    if (item.key === "availability" && !item.evidenceId) {
      const freshEnough =
        context.lastSourceCheckedAt !== null &&
        (now.getTime() - context.lastSourceCheckedAt.getTime()) / 86_400_000 <=
          FRESHNESS_OVERDUE_DAYS;
      if (!freshEnough) {
        problems.push(
          "Availability needs an accepted claim or a source checked within the last 60 days.",
        );
      } else if (!item.note || item.note.trim().length < 20) {
        problems.push("Availability needs a note describing what the source showed.");
      }
      continue;
    }

    if (!item.evidenceId) {
      problems.push(`${item.key} is marked satisfied without an evidence row.`);
      continue;
    }

    const evidence = context.evidence.find((row) => row.id === item.evidenceId);
    if (!evidence) {
      problems.push(`${item.key} cites evidence that does not belong to this record.`);
      continue;
    }
    if (evidence.status !== "accepted") {
      problems.push(`${item.key} cites a claim that has not been accepted.`);
    }
    if (!ITEM_CLAIMS[item.key].includes(evidence.claim)) {
      problems.push(`${item.key} cites a claim of the wrong kind (${evidence.claim}).`);
    }
  }

  return { ok: problems.length === 0, problems };
}

async function loadContext(db: Database, opportunityId: string) {
  const opportunity = await repo.findOpportunityForReview(db, INTERNAL, opportunityId);
  if (!opportunity) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });

  const [sources, evidence, conflicts, matches, tasks, verifications] = await Promise.all(
    [
      repo.listSourcesForOpportunity(db, INTERNAL, opportunityId),
      repo.listEvidenceForOpportunity(db, INTERNAL, opportunityId),
      repo.listOpenConflicts(db, INTERNAL, opportunityId),
      repo.listMatchesForOpportunity(db, INTERNAL, opportunityId),
      repo.listOpenTasks(db, INTERNAL, "opportunity", opportunityId),
      repo.listVerifications(db, INTERNAL, opportunityId),
    ],
  );

  return { opportunity, sources, evidence, conflicts, matches, tasks, verifications };
}

function assertFreshVersion(expectedUpdatedAt: string | undefined, actual: Date) {
  if (!expectedUpdatedAt) return;
  const expected = new Date(expectedUpdatedAt);
  if (Number.isNaN(expected.getTime())) {
    throw new AppError("The version token is not a date.", { code: "BAD_REQUEST" });
  }
  if (Math.abs(expected.getTime() - actual.getTime()) > 1000) {
    throw new AppError(
      "This record changed since you loaded it. Reload before making a decision.",
      { code: "CONFLICT" },
    );
  }
}

export interface VerifyInput {
  readonly opportunityId: string;
  readonly checklist: unknown;
  readonly reason: string;
  readonly expectedUpdatedAt?: string | undefined;
}

export async function verifyOpportunity(db: Database, actor: Actor, input: VerifyInput) {
  const reviewer = await requireReviewer(db, actor, "review_opportunity.verify");
  const reason = requireReason(input.reason, 10);
  const parsed = checklistSchema.safeParse(input.checklist);
  if (!parsed.success) {
    throw new AppError("The verification checklist is malformed.", {
      code: "BAD_REQUEST",
      details: {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  const context = await loadContext(db, input.opportunityId);
  assertFreshVersion(input.expectedUpdatedAt, context.opportunity.updated_at);

  if (context.opportunity.status !== "pending_review") {
    throw new AppError("Only a record under review can be verified.", {
      code: "CONFLICT",
    });
  }
  if (context.opportunity.provider_status === "archived") {
    throw new AppError("The funding provider is archived.", { code: "CONFLICT" });
  }
  if (!context.sources.some((source) => source.status === "accepted")) {
    throw new AppError("An accepted source is required before verification.", {
      code: "CONFLICT",
    });
  }
  if (context.conflicts.length > 0) {
    throw new AppError("Resolve every conflicting claim before verification.", {
      code: "CONFLICT",
      details: { conflicts: context.conflicts.length },
    });
  }
  if (
    context.matches.some(
      (match) => match.status === "pending_review" || match.status === "unresolved",
    )
  ) {
    throw new AppError("Resolve the duplicate matches for this record first.", {
      code: "CONFLICT",
    });
  }
  if (context.tasks.some((task) => task.taskType === "material_change")) {
    throw new AppError("A material source change is still open on this record.", {
      code: "CONFLICT",
    });
  }

  const evaluation = evaluateChecklist(parsed.data, {
    opportunityId: context.opportunity.id,
    lastSourceCheckedAt: context.opportunity.last_source_checked_at,
    evidence: context.evidence,
  });
  if (!evaluation.ok) {
    throw new AppError("The verification checklist is not satisfied.", {
      code: "BAD_REQUEST",
      details: { problems: evaluation.problems },
    });
  }

  const result = await repo.completeVerification(db, INTERNAL, {
    opportunityId: context.opportunity.id,
    reviewerUserId: reviewer.userId,
    checklist: parsed.data,
    reason,
    audit: {
      eventType: "opportunity.verified",
      entityType: "opportunity",
      entityId: context.opportunity.id,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { items: parsed.data.items.length },
    },
  });

  return result;
}

export interface PublishInput {
  readonly opportunityId: string;
  readonly reason: string;
  readonly expectedUpdatedAt?: string | undefined;
}

/**
 * Publication is a separate permission and a separate decision. A reviewer who
 * can verify a record is not automatically allowed to make it public.
 */
export async function publishOpportunity(
  db: Database,
  actor: Actor,
  input: PublishInput,
) {
  const publisher = await requireReviewer(db, actor, "review_opportunity.publish");
  const reason = requireReason(input.reason, 10);
  const context = await loadContext(db, input.opportunityId);
  assertFreshVersion(input.expectedUpdatedAt, context.opportunity.updated_at);

  if (context.opportunity.status !== "verified") {
    throw new AppError("Only a verified record can be published.", { code: "CONFLICT" });
  }
  if (context.opportunity.merged_into_opportunity_id) {
    throw new AppError("This record is merged into another and cannot be published.", {
      code: "CONFLICT",
    });
  }
  if (!context.sources.some((source) => source.status === "accepted")) {
    throw new AppError("An accepted source is required before publication.", {
      code: "CONFLICT",
    });
  }
  if (context.conflicts.length > 0) {
    throw new AppError("Resolve every conflicting claim before publication.", {
      code: "CONFLICT",
    });
  }
  if (context.tasks.some((task) => task.taskType === "material_change")) {
    throw new AppError("A material source change is open on this record.", {
      code: "CONFLICT",
    });
  }

  const latest = context.verifications[0];
  if (!latest || latest.outcome !== "verified") {
    throw new AppError("The latest verification is not a verification.", {
      code: "CONFLICT",
    });
  }

  // Publication needs a second person: the reviewer whose verification made
  // this record publishable cannot also be the one who publishes it.
  if (latest.reviewerUserId === publisher.userId) {
    throw new AppError(
      "Publication needs a second reviewer. The reviewer who verified this record cannot publish it.",
      { code: "FORBIDDEN", details: { reason: "SECOND_PERSON_REQUIRED" } },
    );
  }

  const checkedAt = context.opportunity.last_source_checked_at;
  const stale =
    !checkedAt ||
    (Date.now() - checkedAt.getTime()) / 86_400_000 > FRESHNESS_OVERDUE_DAYS;
  if (stale) {
    throw new AppError(
      "The source has not been checked recently enough to publish this record.",
      { code: "CONFLICT" },
    );
  }

  const published = await repo.publishVerifiedOpportunity(db, INTERNAL, {
    opportunityId: context.opportunity.id,
    publisherUserId: publisher.userId,
    reason,
    audit: {
      eventType: "opportunity.published",
      entityType: "opportunity",
      entityId: context.opportunity.id,
      actorType: "user",
      actorUserId: publisher.userId,
      metadata: {
        slug: context.opportunity.slug,
        verifiedBy: latest.reviewerUserId,
      },
    },
  });

  return published;
}

export interface LifecycleInput {
  readonly opportunityId: string;
  readonly reason: string;
}

export async function rejectOpportunity(
  db: Database,
  actor: Actor,
  input: LifecycleInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_opportunity.reject");
  const reason = requireReason(input.reason, 10);
  return repo.applyReviewTransition(db, INTERNAL, {
    opportunityId: input.opportunityId,
    toStatus: "rejected",
    reviewerUserId: reviewer.userId,
    reason,
    audit: {
      eventType: "opportunity.rejected",
      entityType: "opportunity",
      entityId: input.opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { reason },
    },
  });
}

export async function archiveOpportunityAsReviewer(
  db: Database,
  actor: Actor,
  input: LifecycleInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_opportunity.archive");
  const reason = requireReason(input.reason, 10);
  return repo.applyReviewTransition(db, INTERNAL, {
    opportunityId: input.opportunityId,
    toStatus: "archived",
    reviewerUserId: reviewer.userId,
    reason,
    audit: {
      eventType: "opportunity.archived",
      entityType: "opportunity",
      entityId: input.opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { reason },
    },
  });
}

export async function withdrawOpportunity(
  db: Database,
  actor: Actor,
  input: LifecycleInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_opportunity.withdraw");
  const reason = requireReason(input.reason, 10);
  return repo.applyReviewTransition(db, INTERNAL, {
    opportunityId: input.opportunityId,
    toStatus: "withdrawn",
    reviewerUserId: reviewer.userId,
    reason,
    audit: {
      eventType: "opportunity.withdrawn",
      entityType: "opportunity",
      entityId: input.opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { reason },
    },
  });
}

export async function returnOpportunityToDraft(
  db: Database,
  actor: Actor,
  input: LifecycleInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_candidate.edit");
  const reason = requireReason(input.reason, 10);
  return repo.applyReviewTransition(db, INTERNAL, {
    opportunityId: input.opportunityId,
    toStatus: "draft",
    reviewerUserId: reviewer.userId,
    reason,
    audit: {
      eventType: "opportunity.returned_to_draft",
      entityType: "opportunity",
      entityId: input.opportunityId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { reason },
    },
  });
}
