import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import {
  discoveryCandidateChanges,
  discoveryCandidateMatches,
  discoveryCandidates,
  type DiscoveryCandidate,
  type DiscoveryCandidateChange,
  type DiscoveryCandidateMatch,
} from "@/modules/database/schema";

import { diffExtracted } from "../deduplication/change-detection";
import { candidateDraftSchema, type CandidateDraft } from "../schemas";

/**
 * Candidate records.
 *
 * A candidate is an observation, not an opportunity. Insertion and re-observation
 * are the only writes a discovery run performs here; linking a candidate to a
 * draft is a separate call, and nothing in this module can move an opportunity
 * through its lifecycle.
 */

export interface UpsertCandidateInput extends CandidateDraft {
  readonly runId: string;
  readonly sourceId: string;
  readonly retrievedAt: Date;
}

export interface UpsertCandidateResult {
  readonly candidate: DiscoveryCandidate;
  readonly created: boolean;
  readonly changed: boolean;
  readonly changedFields: readonly string[];
}

export async function findCandidateByUrl(
  db: Database,
  context: AccessContext,
  sourceId: string,
  canonicalUrl: string,
  sectionKey = "",
): Promise<DiscoveryCandidate | null> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const [row] = await db
    .select()
    .from(discoveryCandidates)
    .where(
      and(
        eq(discoveryCandidates.sourceId, sourceId),
        eq(discoveryCandidates.canonicalUrl, canonicalUrl),
        eq(discoveryCandidates.sectionKey, sectionKey),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function upsertCandidate(
  db: Database,
  context: AccessContext,
  input: UpsertCandidateInput,
): Promise<UpsertCandidateResult> {
  requireSystemContext(context, ["discovery", "admin_console"]);
  const draft = candidateDraftSchema.parse(input);
  const existing = await findCandidateByUrl(
    db,
    context,
    input.sourceId,
    draft.canonicalUrl,
    draft.sectionKey ?? "",
  );

  if (!existing) {
    const [row] = await db
      .insert(discoveryCandidates)
      .values({
        runId: input.runId,
        sourceId: input.sourceId,
        originalUrl: draft.originalUrl,
        canonicalUrl: draft.canonicalUrl,
        sectionKey: draft.sectionKey ?? "",
        sectionLabel: draft.sectionLabel ?? null,
        retrievedAt: input.retrievedAt,
        httpStatus: draft.httpStatus,
        contentSha256: draft.contentSha256,
        title: draft.title,
        providerName: draft.providerName,
        extracted: draft.extracted,
        extractionMethod: draft.extractionMethod,
        extractionStatus: draft.extractionStatus,
        evidenceExcerpt: draft.evidenceExcerpt,
        firstSeenAt: input.retrievedAt,
        lastSeenAt: input.retrievedAt,
      })
      .returning();

    if (!row)
      throw new AppError("Candidate insert returned no row.", { code: "INTERNAL" });
    return { candidate: row, created: true, changed: false, changedFields: [] };
  }

  const diff = diffExtracted(existing.extracted, draft.extracted);
  const hashChanged = existing.contentSha256 !== draft.contentSha256;
  const changed = hashChanged || diff.fields.length > 0;
  const changedFields =
    diff.fields.length > 0 ? [...diff.fields] : hashChanged ? ["content"] : [];

  if (changed) {
    await db.insert(discoveryCandidateChanges).values({
      candidateId: existing.id,
      runId: input.runId,
      previousSha256: existing.contentSha256,
      currentSha256: draft.contentSha256,
      changedFields,
      previousValues: diff.previous,
      currentValues: diff.current,
    });
  }

  const [row] = await db
    .update(discoveryCandidates)
    .set({
      runId: input.runId,
      originalUrl: draft.originalUrl,
      sectionLabel: draft.sectionLabel ?? null,
      retrievedAt: input.retrievedAt,
      httpStatus: draft.httpStatus,
      contentSha256: draft.contentSha256,
      title: draft.title,
      providerName: draft.providerName,
      extracted: draft.extracted,
      extractionMethod: draft.extractionMethod,
      extractionStatus: draft.extractionStatus,
      evidenceExcerpt: draft.evidenceExcerpt,
      lastSeenAt: input.retrievedAt,
    })
    .where(eq(discoveryCandidates.id, existing.id))
    .returning();

  if (!row) throw new AppError("Candidate update returned no row.", { code: "INTERNAL" });
  return { candidate: row, created: false, changed, changedFields };
}

export async function linkCandidateToOpportunity(
  db: Database,
  context: AccessContext,
  candidateId: string,
  opportunityId: string,
): Promise<DiscoveryCandidate> {
  requireSystemContext(context, ["discovery", "admin_console"]);

  const [row] = await db
    .update(discoveryCandidates)
    .set({ opportunityId, status: "ingested" })
    .where(eq(discoveryCandidates.id, candidateId))
    .returning();

  if (!row) throw new AppError("Candidate not found.", { code: "NOT_FOUND" });
  return row;
}

export async function setCandidateStatus(
  db: Database,
  context: AccessContext,
  candidateId: string,
  status: DiscoveryCandidate["status"],
): Promise<DiscoveryCandidate> {
  requireSystemContext(context, ["discovery", "admin_console"]);
  const [row] = await db
    .update(discoveryCandidates)
    .set({ status })
    .where(eq(discoveryCandidates.id, candidateId))
    .returning();
  if (!row) throw new AppError("Candidate not found.", { code: "NOT_FOUND" });
  return row;
}

export async function listCandidates(
  db: Database,
  context: AccessContext,
  options: {
    readonly runId?: string;
    readonly sourceId?: string;
    readonly status?: readonly DiscoveryCandidate["status"][];
    readonly limit?: number;
  } = {},
): Promise<DiscoveryCandidate[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);

  const filters = [
    options.runId ? eq(discoveryCandidates.runId, options.runId) : undefined,
    options.sourceId ? eq(discoveryCandidates.sourceId, options.sourceId) : undefined,
    options.status && options.status.length > 0
      ? inArray(discoveryCandidates.status, [...options.status])
      : undefined,
  ].filter((value) => value !== undefined);

  return db
    .select()
    .from(discoveryCandidates)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(discoveryCandidates.lastSeenAt))
    .limit(options.limit ?? 100);
}

export interface RecordMatchInput {
  readonly candidateId: string;
  readonly matchedCandidateId?: string | null;
  readonly matchedOpportunityId?: string | null;
  readonly method:
    "canonical_url" | "provider_and_title" | "title_similarity" | "application_url";
  readonly scoreBasisPoints: number;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly status?: DiscoveryCandidateMatch["status"];
}

export async function recordMatch(
  db: Database,
  context: AccessContext,
  input: RecordMatchInput,
): Promise<DiscoveryCandidateMatch> {
  requireSystemContext(context, ["discovery", "admin_console"]);
  if (!input.matchedCandidateId && !input.matchedOpportunityId) {
    throw new AppError("A match must name a candidate or an opportunity.", {
      code: "BAD_REQUEST",
    });
  }

  const existing = await db
    .select({ id: discoveryCandidateMatches.id })
    .from(discoveryCandidateMatches)
    .where(
      and(
        eq(discoveryCandidateMatches.candidateId, input.candidateId),
        eq(discoveryCandidateMatches.method, input.method),
        input.matchedOpportunityId
          ? eq(discoveryCandidateMatches.matchedOpportunityId, input.matchedOpportunityId)
          : undefined,
        input.matchedCandidateId
          ? eq(discoveryCandidateMatches.matchedCandidateId, input.matchedCandidateId)
          : undefined,
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    const [row] = await db
      .select()
      .from(discoveryCandidateMatches)
      .where(eq(discoveryCandidateMatches.id, existing[0]!.id))
      .limit(1);
    return row!;
  }

  const [row] = await db
    .insert(discoveryCandidateMatches)
    .values({
      candidateId: input.candidateId,
      matchedCandidateId: input.matchedCandidateId ?? null,
      matchedOpportunityId: input.matchedOpportunityId ?? null,
      method: input.method,
      scoreBasisPoints: input.scoreBasisPoints,
      evidence: input.evidence,
      status: input.status ?? "pending_review",
    })
    .returning();

  if (!row) throw new AppError("Match insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function listMatches(
  db: Database,
  context: AccessContext,
  options: {
    readonly candidateId?: string;
    readonly status?: DiscoveryCandidateMatch["status"];
  } = {},
): Promise<DiscoveryCandidateMatch[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  return db
    .select()
    .from(discoveryCandidateMatches)
    .where(
      and(
        options.candidateId
          ? eq(discoveryCandidateMatches.candidateId, options.candidateId)
          : undefined,
        options.status ? eq(discoveryCandidateMatches.status, options.status) : undefined,
      ),
    )
    .orderBy(desc(discoveryCandidateMatches.detectedAt))
    .limit(200);
}

/** Resolving a duplicate is a reviewer decision, so only the console may do it. */
export async function resolveMatch(
  db: Database,
  context: AccessContext,
  input: {
    matchId: string;
    status: Exclude<DiscoveryCandidateMatch["status"], "pending_review">;
    note?: string | null;
  },
): Promise<DiscoveryCandidateMatch> {
  requireSystemContext(context, ["admin_console"]);
  const [row] = await db
    .update(discoveryCandidateMatches)
    .set({
      status: input.status,
      resolvedAt: new Date(),
      resolutionNote: input.note ?? null,
    })
    .where(eq(discoveryCandidateMatches.id, input.matchId))
    .returning();
  if (!row) throw new AppError("Match not found.", { code: "NOT_FOUND" });
  return row;
}

export async function listChanges(
  db: Database,
  context: AccessContext,
  candidateId: string,
): Promise<DiscoveryCandidateChange[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  return db
    .select()
    .from(discoveryCandidateChanges)
    .where(eq(discoveryCandidateChanges.candidateId, candidateId))
    .orderBy(desc(discoveryCandidateChanges.detectedAt));
}
