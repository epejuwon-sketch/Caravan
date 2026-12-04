import "server-only";

import { and, asc, eq, isNull, or, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import {
  discoverySources,
  discoverySourceReviews,
  type DiscoverySource,
  type SourceComplianceStatus,
} from "@/modules/database/schema";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { actorIdOf } from "@/modules/auth/access";

import { hostMatchesDomain } from "../retrieval/url-safety";
import { discoverySourceInputSchema, type DiscoverySourceInput } from "../schemas";

/**
 * The source registry.
 *
 * Registration is an administrative act, not a discovery act: an automated run
 * can read the registry and update its own attempt timestamps, but it cannot
 * add a domain to the allow-list. That is what keeps "the crawler can fetch
 * this" a human decision.
 */

export async function registerSource(
  db: Database,
  context: AccessContext,
  input: DiscoverySourceInput,
): Promise<DiscoverySource> {
  requireSystemContext(context, ["admin_console"]);
  const parsed = discoverySourceInputSchema.parse(input);

  const host = new URL(parsed.baseUrl).hostname.toLowerCase();
  if (!parsed.allowedDomains.some((domain) => hostMatchesDomain(host, domain))) {
    throw new AppError("The source URL is not inside its own domain allow-list.", {
      code: "BAD_REQUEST",
      details: { host, allowedDomains: parsed.allowedDomains },
    });
  }

  const [row] = await db
    .insert(discoverySources)
    .values({
      slug: parsed.slug,
      name: parsed.name,
      category: parsed.category,
      baseUrl: parsed.baseUrl,
      countryCode: parsed.countryCode ?? null,
      languages: parsed.languages,
      retrievalMethod: parsed.retrievalMethod,
      strategy: parsed.strategy,
      allowedDomains: parsed.allowedDomains,
      pollingIntervalMinutes: parsed.pollingIntervalMinutes,
      reliability: parsed.reliability,
      // Registration is not activation: a new source starts inert and cannot be
      // crawled until a reviewer records the activation decision.
      status: "discovered",
      description: parsed.description ?? null,
      publisher: parsed.publisher ?? null,
      opportunitiesUrl: parsed.opportunitiesUrl ?? null,
      contactUrl: parsed.contactUrl ?? null,
      jurisdictions: parsed.jurisdictions ?? [],
      config: parsed.config,
    })
    .onConflictDoNothing()
    .returning();

  if (!row) {
    throw new AppError("A discovery source with that slug or URL already exists.", {
      code: "CONFLICT",
    });
  }
  return row;
}

export async function findSourceById(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<DiscoverySource | null> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const [row] = await db
    .select()
    .from(discoverySources)
    .where(eq(discoverySources.id, id))
    .limit(1);
  return row ?? null;
}

export async function findSourceBySlug(
  db: Database,
  context: AccessContext,
  slug: string,
): Promise<DiscoverySource | null> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const [row] = await db
    .select()
    .from(discoverySources)
    .where(eq(discoverySources.slug, slug))
    .limit(1);
  return row ?? null;
}

export async function listSources(
  db: Database,
  context: AccessContext,
): Promise<DiscoverySource[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  return db.select().from(discoverySources).orderBy(asc(discoverySources.name));
}

/**
 * Active sources whose polling interval has elapsed. The caller starts a run,
 * and the one-live-run-per-source rule decides whether this source is claimed.
 */
export async function listDueSources(
  db: Database,
  context: AccessContext,
  options: { readonly limit: number; readonly now?: Date },
): Promise<DiscoverySource[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const now = options.now ?? new Date();

  return db
    .select()
    .from(discoverySources)
    .where(
      and(
        eq(discoverySources.status, "active"),
        or(
          isNull(discoverySources.lastAttemptAt),
          // Bind an ISO string: postgres-js rejects a raw Date in a sql template.
          sql`${discoverySources.lastAttemptAt} + make_interval(mins => ${discoverySources.pollingIntervalMinutes}) <= ${now.toISOString()}::timestamptz`,
        ),
      ),
    )
    .orderBy(asc(discoverySources.lastAttemptAt))
    .limit(options.limit);
}

export async function recordAttempt(
  db: Database,
  context: AccessContext,
  sourceId: string,
  at: Date = new Date(),
): Promise<void> {
  requireSystemContext(context, ["discovery", "admin_console", "background_job"]);
  await db
    .update(discoverySources)
    .set({ lastAttemptAt: at })
    .where(eq(discoverySources.id, sourceId));
}

export async function recordSuccess(
  db: Database,
  context: AccessContext,
  sourceId: string,
  at: Date = new Date(),
): Promise<void> {
  requireSystemContext(context, ["discovery", "admin_console", "background_job"]);
  await db
    .update(discoverySources)
    .set({ lastSuccessAt: at })
    .where(eq(discoverySources.id, sourceId));
}

export async function setSourceStatus(
  db: Database,
  context: AccessContext,
  sourceId: string,
  status: DiscoverySource["status"],
): Promise<DiscoverySource> {
  requireSystemContext(context, ["admin_console"]);
  const [row] = await db
    .update(discoverySources)
    .set({ status })
    .where(eq(discoverySources.id, sourceId))
    .returning();
  if (!row) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });
  return row;
}

/**
 * Records the outcome of a terms and robots review. This is the only way a
 * source's compliance columns change: activation depends on them, so the change
 * is written with a reason, an evidence URL and an audit event.
 */
export async function recordComplianceReview(
  db: Database,
  context: AccessContext,
  input: {
    readonly sourceId: string;
    readonly termsReviewStatus?: SourceComplianceStatus;
    readonly robotsReviewStatus?: SourceComplianceStatus;
    readonly reason: string;
    readonly evidenceUrl: string | null;
    readonly evidenceNotes?: string | null;
  },
): Promise<DiscoverySource> {
  requireSystemContext(context, ["admin_console"]);
  const reason = input.reason.trim();
  if (reason.length < 10) {
    throw new AppError("A compliance review needs a reason of at least 10 characters.", {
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

    const [updated] = await tx
      .update(discoverySources)
      .set({
        ...(input.termsReviewStatus
          ? { termsReviewStatus: input.termsReviewStatus }
          : {}),
        ...(input.robotsReviewStatus
          ? { robotsReviewStatus: input.robotsReviewStatus }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(discoverySources.id, current.id))
      .returning();
    if (!updated)
      throw new AppError("Source update returned no row.", { code: "INTERNAL" });

    await tx.insert(discoverySourceReviews).values({
      sourceId: current.id,
      reviewerUserId: actorIdOf(context),
      decision: "review",
      reason,
      evidenceUrl: input.evidenceUrl,
      evidenceNotes: input.evidenceNotes ?? null,
      previousStatus: current.status,
      resultingStatus: updated.status,
    });

    await recordAuditEvent(tx, {
      eventType: "discovery.source.compliance_reviewed",
      entityType: "discovery_source",
      entityId: current.id,
      entityRef: current.slug,
      actorType: actorIdOf(context) ? "user" : "system",
      actorUserId: actorIdOf(context),
      metadata: {
        terms: updated.termsReviewStatus,
        robots: updated.robotsReviewStatus,
        previousTerms: current.termsReviewStatus,
        previousRobots: current.robotsReviewStatus,
      },
    });

    return updated;
  });
}
