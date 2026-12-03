import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireOwnUserId,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  applicationStatusHistory,
  applications,
  type Application,
  type ApplicationStatus,
} from "../schema";
import { requireOrganisationPermission } from "./memberships";

export interface CreateApplicationInput {
  readonly opportunityId: string;
  readonly ownerUserId?: string | null;
  readonly ownerOrganisationId?: string | null;
  readonly reference?: string | null;
}

/**
 * Resolves an application the context may act on, or throws "not found".
 * The ownership rule matches documents: owner, or an organisation member with
 * the requested permission.
 */
async function requireApplicationRow(
  db: Database,
  context: AccessContext,
  applicationId: string,
  action: "read" | "modify",
): Promise<Application> {
  const [row] = await db
    .select()
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);

  if (!row) denyPrivate();
  if (isSystemContext(context)) return row;

  if (row.ownerUserId !== null) {
    if (row.ownerUserId !== context.userId) denyPrivate();
    return row;
  }

  if (row.ownerOrganisationId !== null) {
    await requireOrganisationPermission(
      db,
      context,
      row.ownerOrganisationId,
      action === "modify" ? "application:modify" : "application:view",
    );
    return row;
  }

  denyPrivate();
}

export async function createApplication(
  db: Database,
  context: AccessContext,
  input: CreateApplicationInput,
): Promise<Application> {
  if (!isSystemContext(context)) {
    if (input.ownerUserId) requireOwnUserId(context, input.ownerUserId);
    if (input.ownerOrganisationId) {
      await requireOrganisationPermission(
        db,
        context,
        input.ownerOrganisationId,
        "application:modify",
      );
    }
    if (!input.ownerUserId && !input.ownerOrganisationId) denyPrivate();
  }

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
  context: AccessContext,
  input: TransitionApplicationInput,
): Promise<Application> {
  const accessible = await requireApplicationRow(
    db,
    context,
    input.applicationId,
    "modify",
  );

  // The recorded actor must match the context that is actually acting.
  if (isSystemContext(context)) {
    if (input.actorType === "user") denyPrivate();
  } else {
    if (input.actorType !== "user") denyPrivate();
    if (input.actorUserId && input.actorUserId !== accessible.ownerUserId) {
      denyPrivate();
    }
  }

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
  context: AccessContext,
  userId: string,
): Promise<Application[]> {
  requireOwnUserId(context, userId);

  return db
    .select()
    .from(applications)
    .where(and(eq(applications.ownerUserId, userId)))
    .orderBy(desc(applications.createdAt));
}

export async function listApplicationHistory(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<(typeof applicationStatusHistory.$inferSelect)[]> {
  await requireApplicationRow(db, context, applicationId, "read");

  return db
    .select()
    .from(applicationStatusHistory)
    .where(eq(applicationStatusHistory.applicationId, applicationId))
    .orderBy(desc(applicationStatusHistory.createdAt));
}
