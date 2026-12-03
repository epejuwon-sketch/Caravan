import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { applications, documents } from "@/modules/database/schema";

import { findActiveMembership } from "@/modules/database/repositories/memberships";
import { hasOrganisationPermission } from "./permissions";

/**
 * Resource ownership checks.
 *
 * A record that exists but belongs to someone else is reported as not found.
 * That keeps the response identical to a missing record, so ids cannot be used
 * to probe for other people's data.
 */

const NOT_FOUND = "Not found.";

export interface OwnedDocument {
  readonly id: string;
  readonly ownerUserId: string | null;
  readonly ownerOrganisationId: string | null;
  readonly displayName: string;
}

async function loadDocument(
  db: Database,
  documentId: string,
): Promise<OwnedDocument | null> {
  const [row] = await db
    .select({
      id: documents.id,
      ownerUserId: documents.ownerUserId,
      ownerOrganisationId: documents.ownerOrganisationId,
      displayName: documents.displayName,
    })
    .from(documents)
    .where(and(eq(documents.id, documentId), isNull(documents.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function requireDocumentAccess(
  db: Database,
  actor: Actor,
  documentId: string,
  action: "read" | "delete" = "read",
): Promise<OwnedDocument> {
  const document = await loadDocument(db, documentId);
  if (!document) throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });

  if (document.ownerUserId !== null) {
    if (document.ownerUserId !== actor.userId) {
      throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
    }
    return document;
  }

  if (document.ownerOrganisationId !== null) {
    const membership = await findActiveMembership(
      db,
      actor,
      document.ownerOrganisationId,
      actor.userId,
    );
    const permission = action === "delete" ? "application:modify" : "application:view";
    if (!membership || !hasOrganisationPermission(membership.role, permission)) {
      throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
    }
    return document;
  }

  throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
}

export interface OwnedApplication {
  readonly id: string;
  readonly ownerUserId: string | null;
  readonly ownerOrganisationId: string | null;
  readonly status: string;
}

export async function requireApplicationAccess(
  db: Database,
  actor: Actor,
  applicationId: string,
  action: "read" | "modify" = "read",
): Promise<OwnedApplication> {
  const [application] = await db
    .select({
      id: applications.id,
      ownerUserId: applications.ownerUserId,
      ownerOrganisationId: applications.ownerOrganisationId,
      status: applications.status,
    })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);

  if (!application) throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });

  if (application.ownerUserId !== null) {
    if (application.ownerUserId !== actor.userId) {
      throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
    }
    return application;
  }

  if (application.ownerOrganisationId !== null) {
    const membership = await findActiveMembership(
      db,
      actor,
      application.ownerOrganisationId,
      actor.userId,
    );
    const permission = action === "modify" ? "application:modify" : "application:view";
    if (!membership || !hasOrganisationPermission(membership.role, permission)) {
      throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
    }
    return application;
  }

  throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
}

/** A profile is readable only by its owner. */
export function requireApplicantProfileAccess(actor: Actor, profileUserId: string): void {
  if (profileUserId !== actor.userId) {
    throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
  }
}
