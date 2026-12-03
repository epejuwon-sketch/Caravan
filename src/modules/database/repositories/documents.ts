import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireOwnUserId,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import { documents, type DocumentRecord } from "../schema";
import { requireOrganisationPermission } from "./memberships";

export interface CreateDocumentInput {
  readonly ownerUserId?: string | null;
  readonly ownerOrganisationId?: string | null;
  readonly categorySlug: string;
  readonly displayName: string;
  readonly mimeType?: string | null;
  readonly sizeBytes?: number | null;
  readonly checksumSha256?: string | null;
  readonly storageProvider?: string | null;
  readonly storageKey?: string | null;
}

export interface DocumentMetadata {
  readonly id: string;
  readonly categorySlug: string;
  readonly displayName: string;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly uploadStatus: DocumentRecord["uploadStatus"];
  readonly verificationStatus: DocumentRecord["verificationStatus"];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const metadataProjection = {
  id: documents.id,
  categorySlug: documents.categorySlug,
  displayName: documents.displayName,
  mimeType: documents.mimeType,
  sizeBytes: documents.sizeBytes,
  uploadStatus: documents.uploadStatus,
  verificationStatus: documents.verificationStatus,
  createdAt: documents.createdAt,
  updatedAt: documents.updatedAt,
} as const;

/**
 * A document is reachable only by its owner or by a member of the owning
 * organisation with the given permission. Anything else is "not found".
 */
export async function requireDocumentAccess(
  db: Database,
  context: AccessContext,
  documentId: string,
  action: "read" | "modify" = "read",
): Promise<DocumentRecord> {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), isNull(documents.deletedAt)))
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

export async function createDocumentMetadata(
  db: Database,
  context: AccessContext,
  input: CreateDocumentInput,
): Promise<DocumentRecord> {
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

  const [row] = await db
    .insert(documents)
    .values({
      ownerUserId: input.ownerUserId ?? null,
      ownerOrganisationId: input.ownerOrganisationId ?? null,
      categorySlug: input.categorySlug,
      displayName: input.displayName.trim(),
      mimeType: input.mimeType ?? null,
      sizeBytes: input.sizeBytes ?? null,
      checksumSha256: input.checksumSha256 ?? null,
      storageProvider: input.storageProvider ?? null,
      storageKey: input.storageKey ?? null,
    })
    .returning();

  if (!row) throw new AppError("Document insert returned no row.", { code: "INTERNAL" });
  return row;
}

/**
 * Public metadata projection. `storageKey` and `storageProvider` are never
 * selected here: a storage path must not leak through an API response.
 */
export async function listDocumentMetadataForUser(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<DocumentMetadata[]> {
  requireOwnUserId(context, userId);

  return db
    .select(metadataProjection)
    .from(documents)
    .where(and(eq(documents.ownerUserId, userId), isNull(documents.deletedAt)))
    .orderBy(desc(documents.createdAt));
}

export async function listDocumentMetadataForOrganisation(
  db: Database,
  context: AccessContext,
  organisationId: string,
): Promise<DocumentMetadata[]> {
  await requireOrganisationPermission(db, context, organisationId, "application:view");

  return db
    .select(metadataProjection)
    .from(documents)
    .where(
      and(eq(documents.ownerOrganisationId, organisationId), isNull(documents.deletedAt)),
    )
    .orderBy(desc(documents.createdAt));
}

export async function softDeleteDocument(
  db: Database,
  context: AccessContext,
  documentId: string,
): Promise<void> {
  await requireDocumentAccess(db, context, documentId, "modify");

  const [row] = await db
    .update(documents)
    .set({ deletedAt: sql`now()` })
    .where(eq(documents.id, documentId))
    .returning({ id: documents.id });

  if (!row) throw new AppError("Document not found.", { code: "NOT_FOUND" });
}
