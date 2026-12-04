import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  discoverySources,
  type DiscoverySource,
  type SourceHealth,
} from "@/modules/database/schema";

/**
 * Operational health.
 *
 * Health answers "can we retrieve this source right now?", not "is it
 * trustworthy?". A run of failures never touches the reliability grade, so a
 * legitimate ministry whose site is down is degraded, not discredited.
 */
export const HEALTH_THRESHOLDS = { degradedAt: 2, blockedAt: 5 } as const;

export function healthFromFailures(consecutiveFailures: number): SourceHealth {
  if (consecutiveFailures >= HEALTH_THRESHOLDS.blockedAt) return "blocked";
  if (consecutiveFailures >= HEALTH_THRESHOLDS.degradedAt) return "degraded";
  if (consecutiveFailures === 0) return "healthy";
  return "degraded";
}

export interface SourceHealthReport {
  readonly sourceId: string;
  readonly slug: string;
  readonly status: string;
  readonly health: SourceHealth;
  readonly reliabilityGrade: string;
  readonly failureCount: number;
  readonly consecutiveFailures: number;
  readonly lastErrorClass: string | null;
  readonly lastAttemptAt: Date | null;
  readonly lastSuccessAt: Date | null;
  readonly lastVerifiedAt: Date | null;
  readonly recommendations: readonly string[];
}

export async function recordSourceFailure(
  db: Database,
  context: AccessContext,
  input: {
    readonly sourceId: string;
    /** A short, closed-vocabulary class, never an error message. */
    readonly errorClass: string;
    readonly requestId?: string | null;
  },
): Promise<DiscoverySource> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const errorClass = input.errorClass.trim().slice(0, 40);
  if (!/^[a-z0-9_]{3,40}$/.test(errorClass)) {
    throw new AppError("Use a lowercase error class such as retrieval_timeout.", {
      code: "BAD_REQUEST",
    });
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.id, input.sourceId))
      .limit(1)
      .for("update");
    if (!current)
      throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });

    const consecutiveFailures = current.consecutiveFailures + 1;
    const health = healthFromFailures(consecutiveFailures);

    const [updated] = await tx
      .update(discoverySources)
      .set({
        failureCount: current.failureCount + 1,
        consecutiveFailures,
        lastErrorClass: errorClass,
        health,
        updatedAt: new Date(),
      })
      .where(eq(discoverySources.id, current.id))
      .returning();
    if (!updated)
      throw new AppError("Source update returned no row.", { code: "INTERNAL" });

    if (health !== current.health) {
      await recordAuditEvent(tx, {
        eventType: "discovery.source.health_changed",
        entityType: "discovery_source",
        entityId: current.id,
        entityRef: current.slug,
        requestId: input.requestId ?? null,
        metadata: { from: current.health, to: health, consecutiveFailures, errorClass },
      });
    }
    return updated;
  });
}

export async function recordSourceSuccess(
  db: Database,
  context: AccessContext,
  input: { readonly sourceId: string; readonly requestId?: string | null },
): Promise<DiscoverySource> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.id, input.sourceId))
      .limit(1)
      .for("update");
    if (!current)
      throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });

    // Health recovery never changes the lifecycle status: an operator decides
    // whether a paused or blocked source may run again.

    const [updated] = await tx
      .update(discoverySources)
      .set({
        consecutiveFailures: 0,
        health: "healthy",
        lastErrorClass: null,
        updatedAt: new Date(),
      })
      .where(eq(discoverySources.id, current.id))
      .returning();
    if (!updated)
      throw new AppError("Source update returned no row.", { code: "INTERNAL" });

    if (current.health !== "healthy") {
      await recordAuditEvent(tx, {
        eventType: "discovery.source.health_recovered",
        entityType: "discovery_source",
        entityId: current.id,
        entityRef: current.slug,
        requestId: input.requestId ?? null,
        metadata: { from: current.health, to: "healthy" },
      });
    }
    return updated;
  });
}

export async function sourceHealthReport(
  db: Database,
  context: AccessContext,
  sourceId: string,
): Promise<SourceHealthReport> {
  requireSystemContext(context, ["admin_console"]);
  const [source] = await db
    .select()
    .from(discoverySources)
    .where(eq(discoverySources.id, sourceId))
    .limit(1);
  if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });

  const recommendations: string[] = [];
  if (source.health === "blocked") {
    recommendations.push(
      "Retrieval has failed repeatedly. Pause the source and re-review it before the next run.",
    );
  } else if (source.health === "degraded") {
    recommendations.push("Recent retrievals failed. Watch the next scheduled attempt.");
  }
  if (source.termsReviewStatus !== "permitted") {
    recommendations.push("Terms of use have not been reviewed as permitted.");
  }
  if (source.robotsReviewStatus !== "permitted") {
    recommendations.push("The robots/access policy has not been reviewed as permitted.");
  }
  if (source.reliabilityGrade === "unknown") {
    recommendations.push(
      "Reliability is unassessed; do not present its records as authoritative.",
    );
  }

  return {
    sourceId: source.id,
    slug: source.slug,
    status: source.status,
    health: source.health,
    reliabilityGrade: source.reliabilityGrade,
    failureCount: source.failureCount,
    consecutiveFailures: source.consecutiveFailures,
    lastErrorClass: source.lastErrorClass,
    lastAttemptAt: source.lastAttemptAt,
    lastSuccessAt: source.lastSuccessAt,
    lastVerifiedAt: source.lastVerifiedAt,
    recommendations,
  };
}
