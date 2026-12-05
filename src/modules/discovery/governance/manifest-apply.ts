import "server-only";

import { desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import {
  discoverySources,
  discoverySourceReviews,
  type DiscoverySource,
} from "@/modules/database/schema";

import {
  findSourceBySlug,
  recordComplianceReview,
  updateSourceRetrieval,
} from "../repositories/sources";
import { SOURCE_TRANSITIONS, transitionSource, type SourceStatus } from "./lifecycle";
import {
  DECISION_STATUS,
  isReviewStale,
  type GovernanceDecision,
  type ManifestSourceEntry,
  type SourceGovernanceManifest,
} from "./manifest";

const ADMIN = systemContext("admin_console");

/**
 * Replaying the manifest.
 *
 * Planning is read-only and is what the CLI prints by default. Applying repeats
 * the plan inside the same connection, so a decision cannot be applied to a
 * source that changed between the plan and the write without being noticed.
 */

export type ManifestAction = "no_change" | "apply" | "refuse";

export interface ManifestPlanEntry {
  readonly slug: string;
  readonly decision: GovernanceDecision;
  readonly action: ManifestAction;
  readonly currentStatus: string | null;
  readonly desiredStatus: SourceStatus;
  /** The lifecycle steps the plan would take, in order. */
  readonly path: readonly SourceStatus[];
  readonly changes: readonly string[];
  readonly blockers: readonly string[];
}

export interface ManifestPlan {
  readonly manifestVersion: string;
  readonly entries: readonly ManifestPlanEntry[];
  readonly counts: {
    readonly apply: number;
    readonly noChange: number;
    readonly refuse: number;
  };
}

/** Shortest legal path between two lifecycle states, or `null` if none exists. */
export function statusPath(
  from: SourceStatus,
  to: SourceStatus,
): readonly SourceStatus[] | null {
  if (from === to) return [];
  const queue: SourceStatus[][] = [[from]];
  const seen = new Set<SourceStatus>([from]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1]!;
    for (const next of SOURCE_TRANSITIONS[last]) {
      if (seen.has(next)) continue;
      const extended = [...path, next];
      if (next === to) return extended.slice(1);
      seen.add(next);
      queue.push(extended);
    }
  }
  return null;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

function restrictionsOf(source: DiscoverySource): readonly string[] {
  const config = source.config as { restrictions?: unknown } | null;
  const value = config?.restrictions;
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function changesFor(source: DiscoverySource, entry: ManifestSourceEntry): string[] {
  const changes: string[] = [];
  const desired = DECISION_STATUS[entry.decision];
  if (source.status !== desired) changes.push(`status ${source.status} -> ${desired}`);
  if (source.termsReviewStatus !== entry.terms.status) {
    changes.push(`terms ${source.termsReviewStatus} -> ${entry.terms.status}`);
  }
  if (source.robotsReviewStatus !== entry.robots.status) {
    changes.push(`robots ${source.robotsReviewStatus} -> ${entry.robots.status}`);
  }
  if (!sameSet(source.allowedDomains, entry.domains)) {
    changes.push(
      `domains ${source.allowedDomains.join(",")} -> ${entry.domains.join(",")}`,
    );
  }
  if (source.retrievalMethod !== entry.retrieval.method) {
    changes.push(`method ${source.retrievalMethod} -> ${entry.retrieval.method}`);
  }
  if (source.strategy !== entry.retrieval.strategy) {
    changes.push(`strategy ${source.strategy} -> ${entry.retrieval.strategy}`);
  }
  if (source.pollingIntervalMinutes !== entry.retrieval.pollingIntervalMinutes) {
    changes.push(
      `interval ${source.pollingIntervalMinutes} -> ${entry.retrieval.pollingIntervalMinutes}`,
    );
  }
  if (source.opportunitiesUrl !== entry.opportunitiesUrl) {
    changes.push("opportunities URL updated");
  }
  if (!sameSet(restrictionsOf(source), entry.retrieval.restrictions)) {
    changes.push("restrictions updated");
  }
  return changes;
}

function sameDayOrBefore(date: Date, isoDay: string): boolean {
  return date.getTime() <= Date.parse(`${isoDay}T23:59:59.999Z`);
}

async function planEntry(
  db: Database,
  entry: ManifestSourceEntry,
  now: Date,
): Promise<ManifestPlanEntry> {
  const desiredStatus = DECISION_STATUS[entry.decision];
  const blockers: string[] = [];

  const source = await findSourceBySlug(db, ADMIN, entry.slug);
  if (!source) {
    return {
      slug: entry.slug,
      decision: entry.decision,
      action: "refuse",
      currentStatus: null,
      desiredStatus,
      path: [],
      changes: [],
      blockers: ["not registered: run `source:govern seed` before applying a manifest"],
    };
  }

  if (isReviewStale(entry, now)) {
    blockers.push(
      `review dated ${entry.review.reviewedAt} is older than ${entry.evidenceMaxAgeDays} days: re-read the evidence and update the manifest`,
    );
  }

  const [latest] = await db
    .select({ createdAt: discoverySourceReviews.createdAt })
    .from(discoverySourceReviews)
    .where(eq(discoverySourceReviews.sourceId, source.id))
    .orderBy(desc(discoverySourceReviews.createdAt))
    .limit(1);
  if (latest && !sameDayOrBefore(latest.createdAt, entry.review.reviewedAt)) {
    blockers.push(
      `the database holds a review from ${latest.createdAt.toISOString()} that is newer than the manifest entry (${entry.review.reviewedAt})`,
    );
  }

  if (!sameSet(source.allowedDomains, entry.domains)) {
    blockers.push(
      `the registered allow-list (${source.allowedDomains.join(",")}) does not match the manifest (${entry.domains.join(",")})`,
    );
  }

  if (entry.decision === "blocked" && source.status === "active") {
    blockers.push("a live source cannot be blocked by a manifest alone: pause it first");
  }

  const path = statusPath(source.status as SourceStatus, desiredStatus);
  if (!path) {
    blockers.push(`no legal lifecycle path from ${source.status} to ${desiredStatus}`);
  }

  const changes = changesFor(source, entry);

  if (blockers.length > 0) {
    return {
      slug: entry.slug,
      decision: entry.decision,
      action: "refuse",
      currentStatus: source.status,
      desiredStatus,
      path: path ?? [],
      changes,
      blockers,
    };
  }

  return {
    slug: entry.slug,
    decision: entry.decision,
    action: changes.length === 0 ? "no_change" : "apply",
    currentStatus: source.status,
    desiredStatus,
    path: path ?? [],
    changes,
    blockers,
  };
}

export async function planManifestApplication(
  db: Database,
  manifest: SourceGovernanceManifest,
  options: { readonly now?: Date } = {},
): Promise<ManifestPlan> {
  const now = options.now ?? new Date();
  const entries: ManifestPlanEntry[] = [];
  for (const entry of manifest.sources) {
    entries.push(await planEntry(db, entry, now));
  }
  return {
    manifestVersion: manifest.manifestVersion,
    entries,
    counts: {
      apply: entries.filter((entry) => entry.action === "apply").length,
      noChange: entries.filter((entry) => entry.action === "no_change").length,
      refuse: entries.filter((entry) => entry.action === "refuse").length,
    },
  };
}

export interface ManifestApplyResult {
  readonly applied: readonly string[];
  readonly unchanged: readonly string[];
  readonly refused: readonly {
    readonly slug: string;
    readonly blockers: readonly string[];
  }[];
}

export interface ManifestApplyOptions {
  /** Applying activation decisions is never implicit. */
  readonly confirm: boolean;
  /** Continue with the entries that are safe when others are refused. */
  readonly allowPartial?: boolean;
  readonly now?: Date;
}

export async function applyManifestApplication(
  db: Database,
  manifest: SourceGovernanceManifest,
  options: ManifestApplyOptions,
): Promise<ManifestApplyResult> {
  if (options.confirm !== true) {
    throw new AppError(
      "Applying a governance manifest needs explicit confirmation (--confirm).",
      { code: "BAD_REQUEST" },
    );
  }

  const plan = await planManifestApplication(db, manifest, {
    ...(options.now ? { now: options.now } : {}),
  });
  const refused = plan.entries
    .filter((entry) => entry.action === "refuse")
    .map((entry) => ({ slug: entry.slug, blockers: entry.blockers }));

  if (refused.length > 0 && !options.allowPartial) {
    throw new AppError("The manifest was not applied because some entries are refused.", {
      code: "CONFLICT",
      details: { refused },
    });
  }

  const applied: string[] = [];
  const unchanged: string[] = [];

  for (const planned of plan.entries) {
    if (planned.action === "refuse") continue;
    if (planned.action === "no_change") {
      unchanged.push(planned.slug);
      continue;
    }

    const entry = manifest.sources.find((candidate) => candidate.slug === planned.slug);
    if (!entry) throw new AppError("Manifest entry disappeared.", { code: "INTERNAL" });
    const source = await findSourceBySlug(db, ADMIN, entry.slug);
    if (!source) throw new AppError("Source disappeared.", { code: "NOT_FOUND" });

    if (
      source.termsReviewStatus !== entry.terms.status ||
      source.robotsReviewStatus !== entry.robots.status
    ) {
      await recordComplianceReview(db, ADMIN, {
        sourceId: source.id,
        termsReviewStatus: entry.terms.status,
        robotsReviewStatus: entry.robots.status,
        reason: entry.review.reason,
        evidenceUrl: entry.terms.evidenceUrl,
        evidenceNotes: [
          `terms: ${entry.terms.observed}`,
          `robots (${entry.robots.observed}): ${entry.robots.note ?? entry.robots.evidenceUrl}`,
          `manifest ${manifest.manifestVersion}, reviewed ${entry.review.reviewedAt} by ${entry.review.reviewedBy}`,
        ].join(" | "),
      });
    }

    for (const next of planned.path) {
      await transitionSource(db, ADMIN, {
        sourceId: source.id,
        to: next,
        reason: entry.review.reason,
        evidenceUrl: entry.terms.evidenceUrl,
        evidenceNotes: `manifest ${manifest.manifestVersion}, reviewed ${entry.review.reviewedAt} by ${entry.review.reviewedBy}`,
      });
    }

    await updateSourceRetrieval(db, ADMIN, {
      sourceId: source.id,
      opportunitiesUrl: entry.opportunitiesUrl,
      retrievalMethod: entry.retrieval.method,
      strategy: entry.retrieval.strategy,
      pollingIntervalMinutes: entry.retrieval.pollingIntervalMinutes,
      allowedDomains: entry.domains,
      restrictions: entry.retrieval.restrictions,
      reason: `manifest ${manifest.manifestVersion} retrieval configuration`,
    });

    applied.push(planned.slug);
  }

  return { applied, unchanged, refused };
}
