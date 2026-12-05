import "server-only";

import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import {
  discoveryRuns,
  discoveryRunErrors,
  discoverySources,
  type DiscoveryRun,
  type DiscoveryRunError,
} from "@/modules/database/schema";

/**
 * Run bookkeeping.
 *
 * A run is claimed inside a transaction that locks the source row, so two
 * schedulers cannot both start work for one source. A run that is abandoned by
 * a crashed process is reaped after a timeout rather than blocking the source
 * for ever.
 */

/** A run older than this cannot still be executing; its process has gone. */
export const STALE_RUN_MS = 30 * 60 * 1000;

export interface StartRunInput {
  readonly sourceId: string;
  readonly trigger: "manual" | "schedule" | "admin";
  readonly requestId?: string | null;
  readonly connectorId?: string | null;
  readonly connectorVersion?: string | null;
}

export async function startRun(
  db: Database,
  context: AccessContext,
  input: StartRunInput,
): Promise<DiscoveryRun> {
  const internal = requireSystemContext(context, [
    "discovery",
    "admin_console",
    "background_job",
  ]);

  return db.transaction(async (tx) => {
    const [source] = await tx
      .select({ id: discoverySources.id, status: discoverySources.status })
      .from(discoverySources)
      .where(eq(discoverySources.id, input.sourceId))
      .for("update");

    if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });
    if (source.status !== "active") {
      throw new AppError("Only an active source can be run.", { code: "CONFLICT" });
    }

    await tx
      .update(discoveryRuns)
      .set({
        status: "failed",
        finishedAt: new Date(),
        errorSummary: "Run abandoned: the process never recorded a completion.",
      })
      .where(
        and(
          eq(discoveryRuns.sourceId, input.sourceId),
          inArray(discoveryRuns.status, ["queued", "running"]),
          sql`coalesce(${discoveryRuns.startedAt}, ${discoveryRuns.createdAt}) < ${new Date(Date.now() - STALE_RUN_MS).toISOString()}::timestamptz`,
        ),
      );

    const [live] = await tx
      .select({ id: discoveryRuns.id })
      .from(discoveryRuns)
      .where(
        and(
          eq(discoveryRuns.sourceId, input.sourceId),
          inArray(discoveryRuns.status, ["queued", "running"]),
        ),
      )
      .limit(1);

    if (live) {
      throw new AppError("A discovery run is already active for this source.", {
        code: "CONFLICT",
      });
    }

    const [run] = await tx
      .insert(discoveryRuns)
      .values({
        sourceId: input.sourceId,
        trigger: input.trigger,
        status: "running",
        initiatedBy: internal.purpose,
        requestId: input.requestId ?? null,
        connectorId: input.connectorId ?? null,
        connectorVersion: input.connectorVersion ?? null,
        startedAt: new Date(),
      })
      .returning();

    if (!run) throw new AppError("Run insert returned no row.", { code: "INTERNAL" });
    return run;
  });
}

export interface RunCounts {
  readonly retrievedCount: number;
  readonly extractedCount: number;
  readonly failedCount: number;
  readonly duplicateCount: number;
  readonly draftCount: number;
  readonly changedCount: number;
  /** Links the source's policy refused. A refusal is not a processing failure. */
  readonly rejectedCount: number;
}

export async function finishRun(
  db: Database,
  context: AccessContext,
  input: {
    runId: string;
    status: "succeeded" | "partial" | "failed" | "cancelled";
    counts: RunCounts;
    errorSummary?: string | null;
  },
): Promise<DiscoveryRun> {
  requireSystemContext(context, ["discovery", "admin_console", "background_job"]);

  const [row] = await db
    .update(discoveryRuns)
    .set({
      status: input.status,
      finishedAt: new Date(),
      retrievedCount: input.counts.retrievedCount,
      extractedCount: input.counts.extractedCount,
      failedCount: input.counts.failedCount,
      duplicateCount: input.counts.duplicateCount,
      draftCount: input.counts.draftCount,
      changedCount: input.counts.changedCount,
      rejectedCount: input.counts.rejectedCount,
      errorSummary: input.errorSummary ?? null,
    })
    .where(and(eq(discoveryRuns.id, input.runId), eq(discoveryRuns.status, "running")))
    .returning();

  if (!row) {
    throw new AppError("The run is not running or does not exist.", { code: "CONFLICT" });
  }
  return row;
}

export async function addRunError(
  db: Database,
  context: AccessContext,
  input: {
    runId: string;
    stage:
      | "retrieval"
      | "parsing"
      | "extraction"
      | "deduplication"
      | "ingestion"
      | "scheduling"
      | "internal";
    code: string;
    message: string;
    url?: string | null;
  },
): Promise<DiscoveryRunError> {
  requireSystemContext(context, ["discovery", "admin_console", "background_job"]);

  const [row] = await db
    .insert(discoveryRunErrors)
    .values({
      runId: input.runId,
      stage: input.stage,
      code: input.code,
      message: input.message.slice(0, 2000),
      url: input.url ?? null,
    })
    .returning();

  if (!row) throw new AppError("Run error insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function getRun(
  db: Database,
  context: AccessContext,
  runId: string,
): Promise<DiscoveryRun | null> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const [row] = await db
    .select()
    .from(discoveryRuns)
    .where(eq(discoveryRuns.id, runId))
    .limit(1);
  return row ?? null;
}

export async function listRuns(
  db: Database,
  context: AccessContext,
  options: { readonly sourceId?: string; readonly limit?: number } = {},
): Promise<DiscoveryRun[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  const query = db.select().from(discoveryRuns).$dynamic();
  const filtered = options.sourceId
    ? query.where(eq(discoveryRuns.sourceId, options.sourceId))
    : query;
  return filtered.orderBy(desc(discoveryRuns.createdAt)).limit(options.limit ?? 50);
}

export async function listRunErrors(
  db: Database,
  context: AccessContext,
  runId: string,
): Promise<DiscoveryRunError[]> {
  requireSystemContext(context, ["admin_console", "discovery", "background_job"]);
  return db
    .select()
    .from(discoveryRunErrors)
    .where(eq(discoveryRunErrors.runId, runId))
    .orderBy(desc(discoveryRunErrors.createdAt));
}

/**
 * A run left `running` past the timeout is marked failed. Without this a
 * crashed worker would block its source until someone intervened.
 */
export async function reapStaleRuns(
  db: Database,
  context: AccessContext,
  options: { readonly olderThanMinutes?: number; readonly now?: Date } = {},
): Promise<number> {
  requireSystemContext(context, ["discovery", "admin_console", "background_job"]);
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - (options.olderThanMinutes ?? 120) * 60_000);

  const rows = await db
    .update(discoveryRuns)
    .set({
      status: "failed",
      finishedAt: now,
      errorSummary: "Run exceeded its time limit and was reaped.",
    })
    .where(and(eq(discoveryRuns.status, "running"), lt(discoveryRuns.startedAt, cutoff)))
    .returning({ id: discoveryRuns.id });

  return rows.length;
}
