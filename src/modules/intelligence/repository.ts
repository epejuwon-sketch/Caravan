import "server-only";

import { and, desc, eq, gte, sql } from "drizzle-orm";

import type { Database } from "@/modules/database/client";
import { aiInvocations, aiSuggestions } from "@/modules/database/schema";

import type { DroppedClaim, DuplicateClaim, VerifiedClaim } from "./gemini/analyse";

export interface InvocationRecord {
  readonly provider?: string;
  readonly model: string;
  readonly modelReported?: string | null;
  readonly purpose: string;
  readonly status: "succeeded" | "failed" | "skipped";
  readonly errorCategory?: string | null;
  readonly latencyMs?: number | null;
  readonly promptChars?: number | null;
  readonly outputChars?: number | null;
  readonly promptVersion?: string | null;
  readonly promptTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly thoughtTokens?: number | null;
  readonly totalTokens?: number | null;
  readonly attempts?: number | null;
  readonly estimatedCostMicros?: number | null;
  readonly sourceId?: string | null;
  readonly documentUrl?: string | null;
  readonly requestId?: string | null;
}

export async function recordInvocation(
  db: Database,
  record: InvocationRecord,
): Promise<{ id: string }> {
  const [row] = await db
    .insert(aiInvocations)
    .values({
      provider: record.provider ?? "gemini",
      model: record.model,
      modelReported: record.modelReported ?? null,
      purpose: record.purpose,
      status: record.status,
      errorCategory: record.errorCategory ?? null,
      latencyMs: record.latencyMs ?? null,
      promptChars: record.promptChars ?? null,
      outputChars: record.outputChars ?? null,
      promptVersion: record.promptVersion ?? null,
      promptTokens: record.promptTokens ?? null,
      outputTokens: record.outputTokens ?? null,
      thoughtTokens: record.thoughtTokens ?? null,
      totalTokens: record.totalTokens ?? null,
      attempts: record.attempts ?? null,
      estimatedCostMicros: record.estimatedCostMicros ?? null,
      sourceId: record.sourceId ?? null,
      documentUrl: record.documentUrl ?? null,
      requestId: record.requestId ?? null,
    })
    .returning({ id: aiInvocations.id });
  if (!row) throw new Error("The invocation could not be recorded.");
  return row;
}

export async function recordSuggestions(
  db: Database,
  input: {
    readonly invocationId: string;
    readonly sourceId: string | null;
    readonly documentUrl: string;
    readonly claims: readonly VerifiedClaim[];
    readonly dropped: readonly DroppedClaim[];
    readonly duplicates?: readonly DuplicateClaim[];
  },
): Promise<void> {
  const base = {
    invocationId: input.invocationId,
    sourceId: input.sourceId,
    documentUrl: input.documentUrl,
  };
  const rows = [
    ...input.claims.map((claim) => ({
      ...base,
      field: claim.field,
      value: claim.value,
      evidenceQuote: claim.evidenceQuote,
      evidenceVerified: claim.evidenceVerified,
      basis: claim.basis,
      confidenceBasisPoints: claim.confidenceBasisPoints,
    })),
    ...input.dropped.map((claim) => ({
      ...base,
      field: claim.field,
      value: null,
      evidenceQuote: null,
      evidenceVerified: false,
      basis: "explicit",
      confidenceBasisPoints: null,
    })),
    ...(input.duplicates ?? []).map((duplicate) => ({
      ...base,
      field: "duplicate_suggestion",
      value: duplicate.title,
      evidenceQuote: duplicate.evidenceQuote,
      evidenceVerified: false,
      basis: "inferred",
      confidenceBasisPoints: null,
    })),
  ];
  if (rows.length === 0) return;
  await db.insert(aiSuggestions).values(rows);
}

export async function listRecentInvocations(db: Database, limit = 20) {
  return db
    .select()
    .from(aiInvocations)
    .orderBy(desc(aiInvocations.createdAt))
    .limit(Math.min(limit, 100));
}

export async function invocationSummary(db: Database) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${aiInvocations.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) filter (where ${aiInvocations.status} = 'failed')::int`,
      lastSuccessAt: sql<Date | null>`max(${aiInvocations.createdAt}) filter (where ${aiInvocations.status} = 'succeeded')`,
      avgLatencyMs: sql<
        number | null
      >`round(avg(${aiInvocations.latencyMs}) filter (where ${aiInvocations.status} = 'succeeded'))::int`,
    })
    .from(aiInvocations);
  return (
    row ?? { total: 0, succeeded: 0, failed: 0, lastSuccessAt: null, avgLatencyMs: null }
  );
}

export interface UsageWindow {
  readonly requests: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly promptTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  /** Sum of known estimates. Null when no request in the window could be priced. */
  readonly estimatedCostMicros: number | null;
  /** Requests whose cost could not be estimated because pricing is unknown. */
  readonly unpricedRequests: number;
  readonly avgLatencyMs: number | null;
  readonly maxLatencyMs: number | null;
  readonly lastSuccessAt: Date | null;
  readonly lastFailureAt: Date | null;
}

/**
 * Usage over a rolling window, counted from stored invocation rows.
 *
 * A request that failed before the provider answered has no token counts, so it
 * counts towards the request budget but not the spend estimate. That is
 * deliberate: an operator watching cost should not see invented usage.
 */
export async function usageWindow(db: Database, hours: number): Promise<UsageWindow> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const [row] = await db
    .select({
      requests: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${aiInvocations.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) filter (where ${aiInvocations.status} = 'failed')::int`,
      promptTokens: sql<number>`coalesce(sum(${aiInvocations.promptTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${aiInvocations.outputTokens}), 0)::int`,
      totalTokens: sql<number>`coalesce(sum(${aiInvocations.totalTokens}), 0)::int`,
      estimatedCostMicros: sql<
        number | null
      >`sum(${aiInvocations.estimatedCostMicros})::int`,
      unpricedRequests: sql<number>`count(*) filter (where ${aiInvocations.status} = 'succeeded' and ${aiInvocations.estimatedCostMicros} is null)::int`,
      avgLatencyMs: sql<
        number | null
      >`round(avg(${aiInvocations.latencyMs}) filter (where ${aiInvocations.status} = 'succeeded'))::int`,
      maxLatencyMs: sql<
        number | null
      >`max(${aiInvocations.latencyMs}) filter (where ${aiInvocations.status} = 'succeeded')`,
      lastSuccessAt: sql<Date | null>`max(${aiInvocations.createdAt}) filter (where ${aiInvocations.status} = 'succeeded')`,
      lastFailureAt: sql<Date | null>`max(${aiInvocations.createdAt}) filter (where ${aiInvocations.status} = 'failed')`,
    })
    .from(aiInvocations)
    .where(gte(aiInvocations.createdAt, since));
  return (
    row ?? {
      requests: 0,
      succeeded: 0,
      failed: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostMicros: null,
      unpricedRequests: 0,
      avgLatencyMs: null,
      maxLatencyMs: null,
      lastSuccessAt: null,
      lastFailureAt: null,
    }
  );
}

export async function recentFailures(db: Database, limit = 10) {
  return db
    .select({
      id: aiInvocations.id,
      model: aiInvocations.model,
      purpose: aiInvocations.purpose,
      errorCategory: aiInvocations.errorCategory,
      createdAt: aiInvocations.createdAt,
      documentUrl: aiInvocations.documentUrl,
    })
    .from(aiInvocations)
    .where(and(eq(aiInvocations.status, "failed")))
    .orderBy(desc(aiInvocations.createdAt))
    .limit(Math.min(limit, 50));
}

export async function suggestionCounts(db: Database) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      verified: sql<number>`count(*) filter (where ${aiSuggestions.evidenceVerified})::int`,
      dropped: sql<number>`count(*) filter (where not ${aiSuggestions.evidenceVerified})::int`,
      inferred: sql<number>`count(*) filter (where ${aiSuggestions.basis} = 'inferred')::int`,
      ambiguous: sql<number>`count(*) filter (where ${aiSuggestions.basis} = 'ambiguous')::int`,
    })
    .from(aiSuggestions);
  return row ?? { total: 0, verified: 0, dropped: 0, inferred: 0, ambiguous: 0 };
}

export async function suggestionsForInvocation(db: Database, invocationId: string) {
  return db
    .select()
    .from(aiSuggestions)
    .where(eq(aiSuggestions.invocationId, invocationId))
    .orderBy(aiSuggestions.field);
}
