/**
 * Document library services.
 *
 * The database stores metadata; bytes live in private storage under a key the
 * server generates. Every read, upload, update and delete resolves the owning
 * scope from the session first, so a document id from another account or
 * organisation cannot be opened by changing the identifier.
 *
 * There is no malware scanner in this build. Files are validated (size, type,
 * content signature) and stored, never scanned, and the interface says so.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { applications, documents, opportunities, type DocumentRecord } from '@/server/db/schema';
import type { DocumentCategory } from '@/server/db/schema/enums';
import {
  AuthorisationError,
  authorizeOrganisation,
  authorizePlatform,
  canOrganisation,
  getOrganisationRole,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import { buildStorageKey, readObject, removeObject, writeObject } from '@/server/storage/files';
import { findProviderApplication } from '@/modules/provider/access';
import { findAccessibleApplication, type DocumentSummary } from './applications';
import { validateUpload } from './upload-policy';

export type DocumentOutcome =
  { ok: true; documentId: string; notice?: string } | { ok: false; code: string; message: string };

/**
 * Document access follows the application it is attached to. A document on an
 * application is readable by whoever may read that application, which is how an
 * assigned reviewer gets it — and only for the application they were assigned.
 * An unlinked organisation document keeps the organisation-level rule.
 */
async function mayRead(db: AppDatabase, actor: Actor, record: DocumentRecord): Promise<boolean> {
  if (!record.organisationId) return record.ownerUserId === actor.userId;

  if (record.applicationId) {
    const accessible = await findAccessibleApplication(db, actor, record.applicationId);
    if (accessible) return true;
    // The funding provider that owns the programme may read documents the
    // applicant attached to that application. A document kept only in the
    // applicant's private library has no application id, so it is never shared.
    const providerAccess = await findProviderApplication(db, actor, record.applicationId);
    return providerAccess !== null;
  }

  if (!isActiveOrganisationMember(actor, record.organisationId)) return false;
  const role = getOrganisationRole(actor, record.organisationId);
  return role ? canOrganisation(role, 'org.applications.read') : false;
}

async function mayWrite(db: AppDatabase, actor: Actor, record: DocumentRecord): Promise<boolean> {
  if (!record.organisationId) return record.ownerUserId === actor.userId;
  if (!isActiveOrganisationMember(actor, record.organisationId)) return false;

  if (record.applicationId) {
    const accessible = await findAccessibleApplication(db, actor, record.applicationId, {
      permission: 'manage',
    });
    return accessible !== null;
  }

  const role = getOrganisationRole(actor, record.organisationId);
  return role ? canOrganisation(role, 'org.applications.manage') : false;
}

async function findDocument(
  db: AppDatabase,
  actor: Actor,
  documentId: string,
  permission: 'read' | 'write',
): Promise<DocumentRecord | null> {
  const [record] = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.id, documentId),
        isNull(documents.deletedAt),
        eq(documents.status, 'stored'),
      ),
    )
    .limit(1);

  if (!record) return null;
  const allowed =
    permission === 'read' ? await mayRead(db, actor, record) : await mayWrite(db, actor, record);
  return allowed ? record : null;
}

export async function uploadDocument(
  db: AppDatabase,
  input: {
    actor: Actor;
    fileName: string;
    declaredMime?: string | null;
    bytes: Uint8Array;
    category: DocumentCategory;
    description: string | null;
    applicationId?: string | null;
    organisationId?: string | null;
    supersedesId?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<DocumentOutcome> {
  const now = input.now ?? new Date();
  let organisationId = input.organisationId ?? null;
  let ownerUserId = input.actor.userId;

  if (input.applicationId) {
    const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
      permission: 'manage',
    });
    if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };
    organisationId = accessible.application.organisationId ?? null;
    ownerUserId = accessible.application.applicantUserId;
  } else if (organisationId) {
    authorizeOrganisation(input.actor, organisationId, 'org.applications.manage');
  } else {
    authorizePlatform(input.actor, 'self.documents.manage');
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.documentUpload, input.actor.userId, { now });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const decision = validateUpload({
    fileName: input.fileName,
    declaredMime: input.declaredMime,
    bytes: input.bytes,
  });
  if (!decision.ok) {
    return { ok: false, code: decision.code, message: decision.message };
  }

  let version = 1;
  if (input.supersedesId) {
    const previous = await findDocument(db, input.actor, input.supersedesId, 'write');
    if (!previous) {
      return {
        ok: false,
        code: 'not_found',
        message: 'The document being replaced was not found.',
      };
    }
    if ((previous.organisationId ?? null) !== organisationId) {
      return {
        ok: false,
        code: 'scope_mismatch',
        message: 'A new version must belong to the same owner as the document it replaces.',
      };
    }
    version = previous.version + 1;
  }

  const key = buildStorageKey(
    organisationId
      ? { kind: 'organisation', id: organisationId }
      : { kind: 'user', id: ownerUserId },
  );
  const stored = await writeObject(key, input.bytes);

  const [created] = await db
    .insert(documents)
    .values({
      ownerUserId,
      organisationId,
      applicationId: input.applicationId ?? null,
      category: input.category,
      description: input.description,
      fileName: input.fileName.slice(0, 255),
      mimeType: decision.mimeType,
      sizeBytes: decision.sizeBytes,
      storageKey: key,
      checksumSha256: stored.checksumSha256,
      version,
      supersedesId: input.supersedesId ?? null,
      status: 'stored',
      createdAt: now,
    })
    .returning({ id: documents.id });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'document.uploaded',
    entityType: 'document',
    entityId: created!.id,
    organisationId,
    ipHash: input.ipHash ?? null,
    // The filename and the contents are not logged: both can be personal data.
    metadata: { category: input.category, sizeBytes: decision.sizeBytes, version },
  });

  return {
    ok: true,
    documentId: created!.id,
    notice: 'Stored. This environment does not scan uploads for malware.',
  };
}

export type DocumentLibraryRow = DocumentSummary & {
  applicationTitle: string | null;
};

export async function listDocuments(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId?: string | null;
    applicationId?: string | null;
    category?: DocumentCategory | null;
    includeArchived?: boolean;
  },
): Promise<DocumentLibraryRow[]> {
  const organisationId = input.organisationId ?? null;

  if (organisationId) {
    authorizeOrganisation(input.actor, organisationId, 'org.applications.read');
  }

  const conditions = [
    isNull(documents.deletedAt),
    eq(documents.status, 'stored'),
    organisationId
      ? eq(documents.organisationId, organisationId)
      : and(isNull(documents.organisationId), eq(documents.ownerUserId, input.actor.userId))!,
  ];

  if (!input.includeArchived) conditions.push(isNull(documents.archivedAt));
  if (input.applicationId) conditions.push(eq(documents.applicationId, input.applicationId));
  if (input.category) conditions.push(eq(documents.category, input.category));

  return db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      category: documents.category,
      description: documents.description,
      version: documents.version,
      supersedesId: documents.supersedesId,
      applicationId: documents.applicationId,
      createdAt: documents.createdAt,
      applicationTitle: opportunities.title,
    })
    .from(documents)
    .leftJoin(applications, eq(documents.applicationId, applications.id))
    .leftJoin(opportunities, eq(applications.opportunityId, opportunities.id))
    .where(and(...conditions))
    .orderBy(desc(documents.createdAt));
}

export async function updateDocument(
  db: AppDatabase,
  input: {
    actor: Actor;
    documentId: string;
    category: DocumentCategory;
    description: string | null;
    ipHash?: string | null;
  },
): Promise<DocumentOutcome> {
  const record = await findDocument(db, input.actor, input.documentId, 'write');
  if (!record) return { ok: false, code: 'not_found', message: 'Document not found.' };

  await db
    .update(documents)
    .set({ category: input.category, description: input.description })
    .where(eq(documents.id, record.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'document.updated',
    entityType: 'document',
    entityId: record.id,
    organisationId: record.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { category: input.category },
  });

  return { ok: true, documentId: record.id, notice: 'Document details saved.' };
}

/** Archives a document: it stays downloadable, but leaves the active library. */
export async function archiveDocument(
  db: AppDatabase,
  input: { actor: Actor; documentId: string; ipHash?: string | null; now?: Date },
): Promise<DocumentOutcome> {
  const now = input.now ?? new Date();
  const record = await findDocument(db, input.actor, input.documentId, 'write');
  if (!record) return { ok: false, code: 'not_found', message: 'Document not found.' };

  await db.update(documents).set({ archivedAt: now }).where(eq(documents.id, record.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'document.archived',
    entityType: 'document',
    entityId: record.id,
    organisationId: record.organisationId,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, documentId: record.id, notice: 'Document archived.' };
}

/**
 * Removes a document: the metadata row is marked deleted and the bytes are
 * removed from storage. A retention policy beyond this does not exist yet.
 */
export async function deleteDocument(
  db: AppDatabase,
  input: { actor: Actor; documentId: string; ipHash?: string | null; now?: Date },
): Promise<DocumentOutcome> {
  const now = input.now ?? new Date();
  const record = await findDocument(db, input.actor, input.documentId, 'write');
  if (!record) return { ok: false, code: 'not_found', message: 'Document not found.' };

  await db
    .update(documents)
    .set({ deletedAt: now, status: 'deleted' })
    .where(eq(documents.id, record.id));

  if (record.storageKey) await removeObject(record.storageKey);

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'document.deleted',
    entityType: 'document',
    entityId: record.id,
    organisationId: record.organisationId,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, documentId: record.id, notice: 'Document deleted.' };
}

export type DocumentDownload =
  | { ok: true; fileName: string; mimeType: string; bytes: Uint8Array }
  | { ok: false; code: 'not_found' | 'unavailable'; message: string };

/** Authorised read used by the download route. Never a public URL. */
/**
 * Records a refused read, but only when the document really exists.
 *
 * The response is identical either way, so the caller learns nothing about
 * whether an id is real. OLAJI needs the distinction: a mistyped id is noise,
 * while a live document another account may not open is exactly the attempt a
 * reviewer should be able to see.
 */
async function recordDeniedDocumentRead(
  db: AppDatabase,
  actor: Actor,
  documentId: string,
): Promise<void> {
  const [existing] = await db
    .select({ id: documents.id, applicationId: documents.applicationId })
    .from(documents)
    .where(and(eq(documents.id, documentId), isNull(documents.deletedAt)))
    .limit(1);
  if (!existing) return;

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: actor.userId,
    action: 'document.access_denied',
    entityType: 'document',
    entityId: existing.id,
    // The filename and contents are not recorded: neither is needed to review
    // the attempt, and both are personal data.
    metadata: { reason: 'not_authorised' },
  });
}

export async function readDocumentForDownload(
  db: AppDatabase,
  input: { actor: Actor; documentId: string },
): Promise<DocumentDownload> {
  const record = await findDocument(db, input.actor, input.documentId, 'read');
  if (!record) {
    await recordDeniedDocumentRead(db, input.actor, input.documentId);
    return { ok: false, code: 'not_found', message: 'Document not found.' };
  }
  if (!record.storageKey) {
    return { ok: false, code: 'unavailable', message: 'This document has no stored file.' };
  }

  try {
    const bytes = await readObject(record.storageKey);
    return { ok: true, fileName: record.fileName, mimeType: record.mimeType, bytes };
  } catch {
    return {
      ok: false,
      code: 'unavailable',
      message: 'The stored file could not be read on this instance.',
    };
  }
}

/** Version history for one document, oldest first. */
export async function documentVersions(
  db: AppDatabase,
  input: { actor: Actor; documentId: string },
): Promise<DocumentSummary[]> {
  const record = await findDocument(db, input.actor, input.documentId, 'read');
  if (!record) return [];

  // Walk back to the first version, then forward from it. The loop is bounded:
  // a version chain is small, and a corrupt cycle must not spin forever.
  let root: DocumentRecord | null = record;
  const seen = new Set<string>();
  while (root?.supersedesId && !seen.has(root.id) && seen.size < 50) {
    seen.add(root.id);
    const [previous] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, root.supersedesId))
      .limit(1);
    root = previous ?? null;
  }
  if (!root) return [];

  const chainIds = new Set<string>([root.id]);
  let frontier = [root.id];
  for (let depth = 0; depth < 50 && frontier.length > 0; depth += 1) {
    const children = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(inArray(documents.supersedesId, frontier), isNull(documents.deletedAt)));
    frontier = children.map((child) => child.id).filter((id) => !chainIds.has(id));
    for (const id of frontier) chainIds.add(id);
  }

  const rows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      category: documents.category,
      description: documents.description,
      version: documents.version,
      supersedesId: documents.supersedesId,
      applicationId: documents.applicationId,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(and(inArray(documents.id, [...chainIds]), isNull(documents.deletedAt)))
    .orderBy(documents.version);

  return rows;
}

/** Documents that can be attached to a new application without re-uploading. */
export async function reusableDocuments(
  db: AppDatabase,
  input: { actor: Actor; organisationId?: string | null },
): Promise<DocumentSummary[]> {
  const organisationId = input.organisationId ?? null;
  if (organisationId) authorizeOrganisation(input.actor, organisationId, 'org.applications.read');

  try {
    return await listDocuments(db, { actor: input.actor, organisationId, includeArchived: false });
  } catch (error) {
    if (error instanceof AuthorisationError) return [];
    throw error;
  }
}

/** Links an existing document to an application the actor may manage. */
export async function linkDocumentToApplication(
  db: AppDatabase,
  input: {
    actor: Actor;
    documentId: string;
    applicationId: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<DocumentOutcome> {
  const now = input.now ?? new Date();
  const record = await findDocument(db, input.actor, input.documentId, 'write');
  if (!record) return { ok: false, code: 'not_found', message: 'Document not found.' };

  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  if ((record.organisationId ?? null) !== (accessible.application.organisationId ?? null)) {
    return {
      ok: false,
      code: 'scope_mismatch',
      message: 'That document belongs to a different owner and cannot be attached here.',
    };
  }

  await db
    .update(documents)
    .set({ applicationId: accessible.application.id })
    .where(eq(documents.id, record.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'document.linked',
    entityType: 'document',
    entityId: record.id,
    organisationId: record.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { applicationId: accessible.application.id, at: now.toISOString() },
  });

  return { ok: true, documentId: record.id, notice: 'Document attached to the application.' };
}
