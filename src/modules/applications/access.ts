import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { denyPrivate, isSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import { applications, type Application } from "@/modules/database/schema";

import { isTerminal } from "./lifecycle";

/**
 * Application access resolution.
 *
 * An application belongs to exactly one owner: a user or an organisation. A
 * record that exists but is not reachable is reported as missing, so an id
 * cannot be used to discover that someone else's application exists.
 *
 * Organisation access is re-derived from the membership table on every call,
 * never cached, so a member who leaves loses access immediately.
 */

export type ApplicationAction = "read" | "modify" | "submit" | "finance" | "manage_tasks";

const PERMISSION_BY_ACTION = {
  read: "application:view",
  modify: "application:modify",
  submit: "application:submit",
  finance: "application:manage_finances",
  manage_tasks: "application:manage_tasks",
} as const;

export interface ApplicationAccess {
  readonly application: Application;
  readonly capability: "applicant" | "reviewer";
  /** Set when the application is owned by an organisation. */
  readonly organisationId: string | null;
}

export async function requireApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
  action: ApplicationAction = "read",
): Promise<ApplicationAccess> {
  const [row] = await db
    .select()
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);

  if (!row) denyPrivate();
  if (isSystemContext(context)) {
    return {
      application: row,
      capability: "reviewer",
      organisationId: row.ownerOrganisationId,
    };
  }

  if (row.ownerUserId !== null) {
    if (row.ownerUserId !== context.userId) denyPrivate();
    return { application: row, capability: "applicant", organisationId: null };
  }

  if (row.ownerOrganisationId !== null) {
    await requireOrganisationPermission(
      db,
      context,
      row.ownerOrganisationId,
      PERMISSION_BY_ACTION[action],
    );
    return {
      application: row,
      capability: "applicant",
      organisationId: row.ownerOrganisationId,
    };
  }

  denyPrivate();
}

/** An applicant may not change a record once the funder has decided it. */
export function assertApplicantMayEdit(application: Application): void {
  if (isTerminal(application.status)) {
    throw new AppError(
      `This application is ${application.status} and can no longer be edited.`,
      { code: "CONFLICT" },
    );
  }
}

export function requireActor(context: AccessContext): Actor {
  if (isSystemContext(context)) {
    throw new AppError("A signed-in account is required.", { code: "UNAUTHORIZED" });
  }
  return context;
}
