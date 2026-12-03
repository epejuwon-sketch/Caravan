import "server-only";

import type { Actor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import * as repo from "@/modules/database/repositories/review";
import { requireReviewer } from "./authorisation";
import { FRESHNESS_OVERDUE_DAYS, requireReason } from "./shared";

const INTERNAL = systemContext("background_job");

/**
 * Creates a recheck task for every source that is overdue or unreachable. A
 * failed retrieval is never treated as a withdrawal: the record stays as it is
 * and the queue asks a human to look.
 */
export async function sweepSourceFreshness(
  db: Database,
  options: { overdueDays?: number; limit?: number } = {},
): Promise<{ scanned: number; tasksCreated: number }> {
  const overdueDays = options.overdueDays ?? FRESHNESS_OVERDUE_DAYS;
  const rows = await repo.listSourcesDueForRecheck(db, INTERNAL, {
    overdueDays,
    limit: options.limit ?? 200,
  });

  let tasksCreated = 0;
  for (const row of rows) {
    const unreachable = row.source_status === "unreachable";
    const task = await repo.createTaskIfAbsent(db, INTERNAL, {
      taskType: unreachable ? "source_unavailable" : "recheck",
      subjectType: "opportunity",
      subjectId: row.opportunity_id,
      priority: unreachable ? 1 : 2,
      reason: unreachable
        ? "The source could not be reached on its last check."
        : `The source has not been checked since ${row.last_checked_at.toISOString().slice(0, 10)}.`,
      metadata: { sourceId: row.source_id },
    });
    if (task) tasksCreated += 1;
  }

  return { scanned: rows.length, tasksCreated };
}

export interface SourceCheckInput {
  readonly sourceId: string;
  readonly outcome: "ok" | "changed" | "unreachable";
  readonly httpStatus?: number | null;
  readonly contentSha256?: string | null;
  readonly note?: string | null;
}

/**
 * A reviewer records what they saw. Only `ok` moves the last successful check;
 * a changed or unreachable source records an attempt and downgrades the source
 * status so nothing can present it as fresh.
 */
export async function recordSourceCheck(
  db: Database,
  actor: Actor,
  input: SourceCheckInput,
) {
  const reviewer = await requireReviewer(db, actor, "review_source.recheck");
  if (input.outcome !== "ok") requireReason(input.note ?? "", 10);

  const check = await repo.recordSourceCheckWithActor(db, INTERNAL, {
    sourceId: input.sourceId,
    outcome: input.outcome,
    httpStatus: input.httpStatus ?? null,
    contentSha256: input.contentSha256 ?? null,
    note: input.note ?? null,
    checkedByUserId: reviewer.userId,
    audit: {
      eventType: "source.checked",
      entityType: "opportunity_source",
      entityId: input.sourceId,
      actorType: "user",
      actorUserId: reviewer.userId,
      metadata: { outcome: input.outcome },
    },
  });

  return check;
}
