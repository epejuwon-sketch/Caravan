import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  actorIdOf,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  discoverySourceReviews,
  discoverySources,
  discoverySourceStatus,
  type DiscoverySource,
  type SourceReviewDecision,
} from "@/modules/database/schema";

export type SourceStatus = (typeof discoverySourceStatus)[number];

/**
 * Source lifecycle.
 *
 * Registration is not activation, and activation is not trust: a source may be
 * `active` (crawlable) while its reliability grade stays `unknown`. The table
 * below is the only legal way to move between states; anything else is refused
 * before a write happens.
 */
export const SOURCE_TRANSITIONS: Record<SourceStatus, readonly SourceStatus[]> = {
  // A reviewer's first decision on a registered source can be a refusal, so
  // `blocked` is reachable from both pre-activation states.
  discovered: ["under_review", "blocked", "retired"],
  under_review: ["active", "paused", "blocked", "retired"],
  active: ["paused", "degraded", "blocked", "retired"],
  paused: ["active", "under_review", "blocked", "retired"],
  degraded: ["active", "paused", "blocked", "retired"],
  blocked: ["under_review", "retired"],
  failed: ["under_review", "paused", "retired"],
  retired: [],
};

export function canTransition(from: SourceStatus, to: SourceStatus): boolean {
  return SOURCE_TRANSITIONS[from].includes(to);
}

const DECISION_FOR: Record<SourceStatus, SourceReviewDecision> = {
  discovered: "review",
  under_review: "review",
  active: "approve",
  paused: "suspend",
  degraded: "degrade",
  blocked: "block",
  failed: "degrade",
  retired: "retire",
};

export interface SourceTransitionInput {
  readonly sourceId: string;
  readonly to: SourceStatus;
  /** At least ten characters. Stored verbatim on the review record. */
  readonly reason: string;
  readonly evidenceUrl?: string | null;
  readonly evidenceNotes?: string | null;
  readonly requestId?: string | null;
}

/**
 * Activation requires a compliance review of the publisher's terms and of its
 * robots/access policy. A source whose terms prohibit automated retrieval can
 * never be activated, whatever its owner asks for.
 */
export function activationBlockers(source: DiscoverySource): string[] {
  const blockers: string[] = [];
  if (source.termsReviewStatus !== "permitted") {
    blockers.push(`Terms review is ${source.termsReviewStatus}, not permitted.`);
  }
  if (source.robotsReviewStatus !== "permitted") {
    blockers.push(`Robots review is ${source.robotsReviewStatus}, not permitted.`);
  }
  return blockers;
}

export async function transitionSource(
  db: Database,
  context: AccessContext,
  input: SourceTransitionInput,
): Promise<{
  readonly source: DiscoverySource;
  readonly decision: SourceReviewDecision;
}> {
  requireSystemContext(context, ["admin_console"]);

  const reason = input.reason.trim();
  if (reason.length < 10) {
    throw new AppError("A source decision needs a reason of at least 10 characters.", {
      code: "BAD_REQUEST",
    });
  }
  const evidenceUrl = input.evidenceUrl ?? null;
  if (evidenceUrl && !/^https:\/\/[^\s]+$/.test(evidenceUrl)) {
    throw new AppError("Source evidence must be an https URL.", { code: "BAD_REQUEST" });
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.id, input.sourceId))
      .limit(1)
      .for("update");

    if (!current) {
      throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });
    }

    const from = current.status as SourceStatus;
    if (!canTransition(from, input.to)) {
      throw new AppError(`A source cannot move from ${from} to ${input.to}.`, {
        code: "CONFLICT",
        details: { from, to: input.to },
      });
    }

    if (input.to === "active") {
      const blockers = activationBlockers(current);
      if (blockers.length > 0) {
        throw new AppError("The source cannot be activated yet.", {
          code: "CONFLICT",
          details: { blockers },
        });
      }
    }

    // A source that has never been activated is being approved, not reinstated,
    // even though the seed state it starts from is `paused`.
    const decision: SourceReviewDecision =
      input.to === "active" &&
      (from === "paused" || from === "degraded") &&
      current.activatedAt !== null
        ? "reinstate"
        : DECISION_FOR[input.to];

    const [updated] = await tx
      .update(discoverySources)
      .set({
        status: input.to,
        ...(input.to === "active" ? { activatedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(discoverySources.id, current.id))
      .returning();

    if (!updated)
      throw new AppError("Source update returned no row.", { code: "INTERNAL" });

    await tx.insert(discoverySourceReviews).values({
      sourceId: current.id,
      reviewerUserId: actorIdOf(context),
      decision,
      reason,
      evidenceUrl,
      evidenceNotes: input.evidenceNotes ?? null,
      previousStatus: from,
      resultingStatus: input.to,
    });

    await recordAuditEvent(tx, {
      eventType: "discovery.source.status_changed",
      entityType: "discovery_source",
      entityId: current.id,
      entityRef: current.slug,
      actorType: actorIdOf(context) ? "user" : "system",
      actorUserId: actorIdOf(context),
      requestId: input.requestId ?? null,
      metadata: { from, to: input.to, decision },
    });

    return { source: updated, decision };
  });
}
