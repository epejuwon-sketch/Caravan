import "server-only";

import { desc, eq, sql } from "drizzle-orm";

import type { Database } from "@/modules/database/client";
import { aiInvocations, aiSuggestions } from "@/modules/database/schema";

import type { DroppedClaim, VerifiedClaim } from "./gemini/analyse";

export interface InvocationRecord {
  readonly provider?: string;
  readonly model: string;
  readonly purpose: string;
  readonly status: "succeeded" | "failed" | "skipped";
  readonly errorCategory?: string | null;
  readonly latencyMs?: number | null;
  readonly promptChars?: number | null;
  readonly outputChars?: number | null;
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
      purpose: record.purpose,
      status: record.status,
      errorCategory: record.errorCategory ?? null,
      latencyMs: record.latencyMs ?? null,
      promptChars: record.promptChars ?? null,
      outputChars: record.outputChars ?? null,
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
  },
): Promise<void> {
  const rows = [
    ...input.claims.map((claim) => ({
      invocationId: input.invocationId,
      sourceId: input.sourceId,
      documentUrl: input.documentUrl,
      field: claim.field,
      value: claim.value,
      evidenceQuote: claim.evidenceQuote,
      evidenceVerified: true,
    })),
    ...input.dropped.map((claim) => ({
      invocationId: input.invocationId,
      sourceId: input.sourceId,
      documentUrl: input.documentUrl,
      field: claim.field,
      value: null,
      evidenceQuote: null,
      evidenceVerified: false,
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

export async function suggestionCounts(db: Database) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      verified: sql<number>`count(*) filter (where ${aiSuggestions.evidenceVerified})::int`,
      dropped: sql<number>`count(*) filter (where not ${aiSuggestions.evidenceVerified})::int`,
    })
    .from(aiSuggestions);
  return row ?? { total: 0, verified: 0, dropped: 0 };
}

export async function suggestionsForInvocation(db: Database, invocationId: string) {
  return db
    .select()
    .from(aiSuggestions)
    .where(eq(aiSuggestions.invocationId, invocationId))
    .orderBy(aiSuggestions.field);
}
