import "server-only";

import type { AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { AppError } from "@/lib/errors";

import {
  runSource,
  type PipelineDependencies,
  type RunSourceResult,
} from "../ingestion/pipeline";
import * as repo from "../repositories";

/**
 * Scheduler coordination.
 *
 * Two schedulers may run at once. They do not need a global lock because the
 * per-source claim in `startRun` is transactional: the second one loses with a
 * CONFLICT and moves on. That keeps the scheduler stateless and safe to run
 * from more than one process.
 */

export interface DueRunSummary {
  readonly attempted: number;
  readonly skipped: number;
  readonly results: readonly RunSourceResult[];
  readonly failures: readonly { readonly sourceId: string; readonly message: string }[];
  readonly reapedRuns: number;
}

export async function runDueSources(
  db: Database,
  context: AccessContext,
  dependencies: PipelineDependencies,
  options: {
    readonly limit?: number;
    readonly requestId?: string | null;
    readonly dryRun?: boolean;
  } = {},
): Promise<DueRunSummary> {
  const reapedRuns = await repo.reapStaleRuns(db, context);
  const due = await repo.listDueSources(db, context, { limit: options.limit ?? 5 });

  const results: RunSourceResult[] = [];
  const failures: { sourceId: string; message: string }[] = [];
  let skipped = 0;

  for (const source of due) {
    try {
      const result = await runSource(
        db,
        context,
        source,
        {
          trigger: "schedule",
          requestId: options.requestId ?? null,
          dryRun: options.dryRun ?? false,
        },
        dependencies,
      );
      results.push(result);
    } catch (error) {
      if (error instanceof AppError && error.code === "CONFLICT") {
        skipped += 1;
        continue;
      }
      failures.push({
        sourceId: source.id,
        message: error instanceof Error ? error.message : "The run failed.",
      });
    }
  }

  return { attempted: due.length, skipped, results, failures, reapedRuns };
}
