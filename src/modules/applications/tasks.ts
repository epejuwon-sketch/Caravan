import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  applicationTasks,
  opportunities,
  type ActionPriority,
  type ApplicationDueSource,
  type ApplicationTaskKind,
  type ApplicationTaskStatus,
} from "@/modules/database/schema";

import { assertApplicantMayEdit, requireApplication } from "./access";

/**
 * Application tasks and milestones.
 *
 * A due date is either the funder's or the applicant's, and the two are kept
 * apart. A funder deadline must be the opportunity's own closing date; a date
 * the applicant invents cannot be recorded as a funder requirement.
 */

export interface CreateTaskInput {
  readonly applicationId: string;
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly kind?: ApplicationTaskKind | undefined;
  readonly priority?: ActionPriority | undefined;
  readonly dueAt?: Date | null | undefined;
  readonly dueSource?: ApplicationDueSource | undefined;
}

export async function createTask(
  db: Database,
  actor: Actor,
  input: CreateTaskInput,
): Promise<{ readonly id: string }> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "manage_tasks",
  );
  assertApplicantMayEdit(application);

  const title = input.title.trim();
  if (title === "") throw new AppError("Name the task.", { code: "BAD_REQUEST" });
  if (title.length > 200)
    throw new AppError("That title is too long.", { code: "BAD_REQUEST" });

  const dueSource = input.dueSource ?? "applicant";
  if (dueSource === "funder") {
    const [opportunity] = await db
      .select({ closesAt: opportunities.closesAt })
      .from(opportunities)
      .where(eq(opportunities.id, application.opportunityId))
      .limit(1);
    if (!opportunity?.closesAt) {
      throw new AppError("This opportunity states no deadline to copy.", {
        code: "BAD_REQUEST",
      });
    }
    if (!input.dueAt || input.dueAt.getTime() !== opportunity.closesAt.getTime()) {
      throw new AppError("A funder deadline must match the opportunity's closing date.", {
        code: "BAD_REQUEST",
      });
    }
  }

  const [row] = await db
    .insert(applicationTasks)
    .values({
      applicationId: input.applicationId,
      title,
      description: input.description?.trim() || null,
      kind: input.kind ?? "task",
      priority: input.priority ?? "medium",
      dueAt: input.dueAt ?? null,
      dueSource,
      createdByUserId: actor.userId,
      ownerUserId: actor.userId,
    })
    .returning({ id: applicationTasks.id });

  if (!row) throw new AppError("Task insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function setTaskStatus(
  db: Database,
  actor: Actor,
  input: {
    readonly applicationId: string;
    readonly taskId: string;
    readonly status: ApplicationTaskStatus;
  },
): Promise<void> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "manage_tasks",
  );
  assertApplicantMayEdit(application);

  const completedAt = input.status === "done" ? new Date() : null;
  const updated = await db
    .update(applicationTasks)
    .set({ status: input.status, completedAt, updatedAt: new Date() })
    .where(
      and(
        eq(applicationTasks.id, input.taskId),
        eq(applicationTasks.applicationId, input.applicationId),
      ),
    )
    .returning({ id: applicationTasks.id });

  if (updated.length === 0) throw new AppError("Task not found.", { code: "NOT_FOUND" });
}

export async function listTasks(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<readonly { id: string; title: string; status: ApplicationTaskStatus }[]> {
  await requireApplication(db, actor, applicationId, "read");
  const rows = await db
    .select({
      id: applicationTasks.id,
      title: applicationTasks.title,
      status: applicationTasks.status,
    })
    .from(applicationTasks)
    .where(eq(applicationTasks.applicationId, applicationId))
    .orderBy(asc(applicationTasks.dueAt));
  return rows;
}
