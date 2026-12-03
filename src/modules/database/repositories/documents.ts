import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";

import type { Database } from "../client";
import { documents, type DocumentRecord } from "../schema";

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

export async function createDocumentMetadata(
  db: Database,
  input: CreateDocumentInput,
): Promise<DocumentRecord> {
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
  userId: string,
): Promise<DocumentMetadata[]> {
  return db
    .select({
      id: documents.id,
      categorySlug: documents.categorySlug,
      displayName: documents.displayName,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      uploadStatus: documents.uploadStatus,
      verificationStatus: documents.verificationStatus,
      createdAt: documents.createdAt,
      updatedAt: documents.updatedAt,
    })
    .from(documents)
    .where(and(eq(documents.ownerUserId, userId), isNull(documents.deletedAt)))
    .orderBy(desc(documents.createdAt));
}

export async function listDocumentMetadataForOrganisation(
  db: Database,
  organisationId: string,
): Promise<DocumentMetadata[]> {
  return db
    .select({
      id: documents.id,
      categorySlug: documents.categorySlug,
      displayName: documents.displayName,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      uploadStatus: documents.uploadStatus,
      verificationStatus: documents.verificationStatus,
      createdAt: documents.createdAt,
      updatedAt: documents.updatedAt,
    })
    .from(documents)
    .where(
      and(eq(documents.ownerOrganisationId, organisationId), isNull(documents.deletedAt)),
    )
    .orderBy(desc(documents.createdAt));
}

export async function softDeleteDocument(
  db: Database,
  documentId: string,
): Promise<void> {
  const [row] = await db
    .update(documents)
    .set({ deletedAt: sql`now()` })
    .where(eq(documents.id, documentId))
    .returning({ id: documents.id });

  if (!row) throw new AppError("Document not found.", { code: "NOT_FOUND" });
}
