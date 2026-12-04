import "server-only";

import { eq, lt, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Database } from "@/modules/database/client";
import { authSessions, authTokens, retentionRuns } from "@/modules/database/schema";

import { findCategory, RETENTION_CATEGORIES, type RetentionCategory } from "./policy";

export type RetentionMode = "dry_run" | "apply";

export interface CategoryOutcome {
  readonly id: string;
  readonly status: RetentionCategory["status"];
  readonly eligible: number;
  readonly deleted: number;
  readonly detail: string;
}

export interface RetentionRunResult {
  readonly runId: string;
  readonly mode: RetentionMode;
  readonly status: "succeeded" | "partial" | "failed";
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly outcomes: readonly CategoryOutcome[];
}

interface Evaluator {
  readonly id: string;
  count(db: Database, now: Date): Promise<number>;
  remove?(db: Database, now: Date): Promise<number>;
}

const EVALUATORS: readonly Evaluator[] = [
  {
    id: "expired-auth-tokens",
    async count(db, now) {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(authTokens)
        .where(lt(authTokens.expiresAt, now));
      return row?.count ?? 0;
    },
    async remove(db, now) {
      const rows = await db
        .delete(authTokens)
        .where(lt(authTokens.expiresAt, now))
        .returning({ id: authTokens.id });
      return rows.length;
    },
  },
  {
    id: "expired-auth-sessions",
    async count(db, now) {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(authSessions)
        .where(lt(authSessions.expiresAt, now));
      return row?.count ?? 0;
    },
    async remove(db, now) {
      const rows = await db
        .delete(authSessions)
        .where(lt(authSessions.expiresAt, now))
        .returning({ id: authSessions.id });
      return rows.length;
    },
  },
];

function outcomeFor(
  category: RetentionCategory,
  eligible: number,
  deleted: number,
  detail: string,
): CategoryOutcome {
  return { id: category.id, status: category.status, eligible, deleted, detail };
}

/**
 * Evaluates every category. Dry run is the default; `apply` only deletes for
 * ENFORCED categories and never touches protected records.
 */
export async function runRetention(
  db: Database,
  options: {
    readonly mode?: RetentionMode;
    readonly categories?: readonly string[];
    readonly now?: Date;
  } = {},
): Promise<RetentionRunResult> {
  const mode: RetentionMode = options.mode ?? "dry_run";
  const now = options.now ?? new Date();
  const selected = options.categories?.length
    ? options.categories.map((id) => {
        const category = findCategory(id);
        if (!category) {
          throw new AppError(`Unknown retention category "${id}".`, {
            code: "BAD_REQUEST",
          });
        }
        return category;
      })
    : RETENTION_CATEGORIES;

  const [run] = await db
    .insert(retentionRuns)
    .values({
      mode,
      status: "running",
      categories: selected.map((category) => category.id).join(","),
    })
    .returning({ id: retentionRuns.id });
  if (!run)
    throw new AppError("Retention run could not be recorded.", { code: "INTERNAL" });

  const outcomes: CategoryOutcome[] = [];
  const failures: string[] = [];

  for (const category of selected) {
    const evaluator = EVALUATORS.find((item) => item.id === category.id);
    if (!evaluator) {
      outcomes.push(
        outcomeFor(
          category,
          0,
          0,
          category.status === "ENFORCED"
            ? "No evaluator is implemented for this category."
            : "No automatic action; see the retention schedule.",
        ),
      );
      continue;
    }
    try {
      const eligible = await evaluator.count(db, now);
      const deleted =
        mode === "apply" && category.status === "ENFORCED" && evaluator.remove
          ? await evaluator.remove(db, now)
          : 0;
      outcomes.push(
        outcomeFor(
          category,
          eligible,
          deleted,
          mode === "apply" && category.status === "ENFORCED"
            ? "Expired records removed."
            : category.status === "ENFORCED"
              ? "Eligible for removal; dry run made no change."
              : "No automatic action; see the retention schedule.",
        ),
      );
    } catch (error) {
      failures.push(category.id);
      outcomes.push(
        outcomeFor(
          category,
          0,
          0,
          `Evaluation failed: ${error instanceof Error ? error.name : "unknown error"}.`,
        ),
      );
    }
  }

  const status: RetentionRunResult["status"] =
    failures.length === 0
      ? "succeeded"
      : failures.length === selected.length
        ? "failed"
        : "partial";
  const finishedAt = new Date();

  await db
    .update(retentionRuns)
    .set({
      status,
      finishedAt,
      detail: JSON.stringify({ outcomes, failures }),
    })
    .where(eq(retentionRuns.id, run.id));

  return {
    runId: run.id,
    mode,
    status,
    startedAt: now.toISOString(),
    finishedAt: finishedAt.toISOString(),
    outcomes,
  };
}

export async function listRetentionRuns(
  db: Database,
  limit = 20,
): Promise<{ id: string; mode: string; status: string; startedAt: Date }[]> {
  return db
    .select({
      id: retentionRuns.id,
      mode: retentionRuns.mode,
      status: retentionRuns.status,
      startedAt: retentionRuns.startedAt,
    })
    .from(retentionRuns)
    .orderBy(sql`${retentionRuns.startedAt} desc`)
    .limit(Math.min(Math.max(limit, 1), 100));
}
