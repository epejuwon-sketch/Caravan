import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import * as repo from "@/modules/database/repositories";
import type { ReviewerPermission } from "@/modules/database/schema";
import { provisionReviewer } from "@/modules/review/authorisation";
import { BASE_REVIEWER_PERMISSIONS } from "@/modules/review/permissions";
import { decideEvidence } from "@/modules/review/evidence";

import { actorFor, makeDraft, makeProvider, makeReviewer } from "./registry-helpers";

const SYSTEM = systemContext("admin_console");

/** A verified operator account: the only account that may grant authority. */
export async function makeOperator(email = "operator@example.com"): Promise<string> {
  return makeReviewer(email);
}

export async function makeReviewerAccount(
  email = "reviewer@example.com",
  permissions: readonly ReviewerPermission[] = BASE_REVIEWER_PERMISSIONS,
): Promise<{ id: string; actor: Actor; operatorId: string }> {
  const id = await makeReviewer(email);
  const operatorId = await makeOperator(`operator-${email}`);
  await provisionReviewer(getDatabase(), {
    userId: id,
    operatorUserId: operatorId,
    reason: "Test reviewer grant",
    permissions,
  });
  return { id, actor: actorFor(id), operatorId };
}

export const FULL_CHECKLIST_CLAIMS = [
  "provider_identity",
  "programme_purpose",
  "award_amount",
  "eligible_countries",
  "deadline",
  "application_url",
  "availability",
] as const;

export interface ReviewableOpportunity {
  readonly opportunityId: string;
  readonly providerId: string;
  readonly sourceId: string;
  readonly reviewerId: string;
  readonly reviewer: Actor;
  readonly evidenceIds: Record<string, string>;
}

/**
 * Builds a record that is ready for a verification decision: one accepted
 * source, one accepted claim of each kind, and status `pending_review`.
 */
export async function makeReviewableOpportunity(
  options: {
    slug?: string;
    reviewerEmail?: string;
  } = {},
): Promise<ReviewableOpportunity> {
  const db = getDatabase();
  const provider = await makeProvider({
    slug: `provider-${options.slug ?? "reviewable"}`,
  });
  const reviewer = await makeReviewerAccount(
    options.reviewerEmail ?? "reviewer@example.com",
  );
  const draft = await makeDraft({
    providerId: provider.id,
    slug: options.slug ?? "reviewable-grant",
  });

  const source = await repo.addSource(db, SYSTEM, {
    opportunityId: draft.id,
    sourceUrl: `https://funder.example.com/${options.slug ?? "reviewable-grant"}`,
    sourceTitle: "Official programme page",
    sourceType: "provider_page",
  });
  await repo.acceptSource(db, SYSTEM, {
    sourceId: source.id,
    reviewerUserId: reviewer.id,
    note: "Official page checked.",
  });

  await repo.transitionOpportunityStatus(db, SYSTEM, {
    opportunityId: draft.id,
    toStatus: "pending_review",
    actorType: "user",
    actorUserId: reviewer.id,
  });

  const evidenceIds: Record<string, string> = {};
  for (const claim of FULL_CHECKLIST_CLAIMS) {
    const evidence = await repo.addEvidenceClaim(db, SYSTEM, {
      opportunityId: draft.id,
      sourceId: source.id,
      claim,
      valueText: claim === "deadline" ? "2099-01-31" : `${claim} value`,
      excerpt: `The official page states the ${claim.replace(/_/g, " ")} for this programme.`,
      sourceLocation: "Programme details",
    });
    await decideEvidence(db, reviewer.actor, {
      evidenceId: evidence.id,
      decision: "accept",
      reason: "Source text supports the claim.",
    });
    evidenceIds[claim] = evidence.id;
  }

  return {
    opportunityId: draft.id,
    providerId: provider.id,
    sourceId: source.id,
    reviewerId: reviewer.id,
    reviewer: reviewer.actor,
    evidenceIds,
  };
}

export function fullChecklist(evidenceIds: Record<string, string>) {
  return {
    items: [
      {
        key: "provider_identity",
        status: "satisfied",
        evidenceId: evidenceIds.provider_identity,
      },
      {
        key: "programme_identity",
        status: "satisfied",
        evidenceId: evidenceIds.programme_purpose,
      },
      { key: "funding", status: "satisfied", evidenceId: evidenceIds.award_amount },
      {
        key: "eligibility",
        status: "satisfied",
        evidenceId: evidenceIds.eligible_countries,
      },
      { key: "dates", status: "satisfied", evidenceId: evidenceIds.deadline },
      {
        key: "application",
        status: "satisfied",
        evidenceId: evidenceIds.application_url,
      },
      { key: "availability", status: "satisfied", evidenceId: evidenceIds.availability },
    ],
  };
}

export async function countAudit(eventType: string): Promise<number> {
  const rows = await getSqlClient().unsafe<{ count: string }[]>(
    `select count(*)::text as count from audit_events where event_type = $1`,
    [eventType],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function attemptUpdate(table: string, id: string): Promise<unknown> {
  try {
    await getSqlClient().unsafe(
      `update ${table} set created_at = created_at where id = $1`,
      [id],
    );
    return null;
  } catch (error) {
    return error;
  }
}
