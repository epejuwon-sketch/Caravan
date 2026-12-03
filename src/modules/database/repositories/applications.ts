import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";

import type { Database } from "../client";
import {
  applicationStatusHistory,
  applications,
  type Application,
  type ApplicationStatus,
} from "../schema";

export interface CreateApplicationInput {
  readonly opportunityId: string;
  readonly ownerUserId?: string | null;
  readonly ownerOrganisationId?: string | null;
  readonly reference?: string | null;
}

export async function createApplication(
  db: Database,
  input: CreateApplicationInput,
): Promise<Application> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(applications)
      .values({
        opportunityId: input.opportunityId,
        ownerUserId: input.ownerUserId ?? null,
        ownerOrganisationId: input.ownerOrganisationId ?? null,
        reference: input.reference ?? null,
      })
      .returning();

    if (!row)
      throw new AppError("Application insert returned no row.", { code: "INTERNAL" });

    await tx.insert(applicationStatusHistory).values({
      applicationId: row.id,
      fromStatus: null,
      toStatus: "draft",
      actorType: input.ownerUserId ? "user" : "system",
      actorUserId: input.ownerUserId ?? null,
      note: "application created",
    });

    return row;
  });
}

export interface TransitionApplicationInput {
  readonly applicationId: string;
  readonly toStatus: ApplicationStatus;
  readonly actorType: "user" | "system" | "automation";
  readonly actorUserId?: string | null;
  readonly note?: string | null;
}

export async function transitionApplicationStatus(
  db: Database,
  input: TransitionApplicationInput,
): Promise<Application> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(applications)
      .where(eq(applications.id, input.applicationId))
      .for("update");

    if (!current) throw new AppError("Application not found.", { code: "NOT_FOUND" });
    if (current.status === input.toStatus) {
      throw new AppError(`Application is already ${input.toStatus}.`, {
        code: "CONFLICT",
      });
    }

    const submittedAt =
      input.toStatus === "submitted"
        ? (current.submittedAt ?? new Date())
        : current.submittedAt;

    const [updated] = await tx
      .update(applications)
      .set({ status: input.toStatus, submittedAt })
      .where(eq(applications.id, input.applicationId))
      .returning();

    if (!updated)
      throw new AppError("Application update returned no row.", { code: "INTERNAL" });

    await tx.insert(applicationStatusHistory).values({
      applicationId: input.applicationId,
      fromStatus: current.status,
      toStatus: input.toStatus,
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      note: input.note ?? null,
    });

    return updated;
  });
}

export async function listApplicationsForUser(
  db: Database,
  userId: string,
): Promise<Application[]> {
  return db
    .select()
    .from(applications)
    .where(and(eq(applications.ownerUserId, userId)))
    .orderBy(desc(applications.createdAt));
}

export async function listApplicationHistory(
  db: Database,
  applicationId: string,
): Promise<(typeof applicationStatusHistory.$inferSelect)[]> {
  return db
    .select()
    .from(applicationStatusHistory)
    .where(eq(applicationStatusHistory.applicationId, applicationId))
    .orderBy(desc(applicationStatusHistory.createdAt));
}
