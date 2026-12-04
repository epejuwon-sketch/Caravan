import "server-only";

import { and, desc, eq, lt } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";

import type { Database } from "../client";
import { auditEvents, type AuditEvent } from "../schema";

/** Keys whose presence in metadata would leak a credential or document body. */
const FORBIDDEN_METADATA_KEYS = [
  "password",
  "passwordhash",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "session",
  "documentbody",
  "filecontents",
];

function assertSafeMetadata(metadata: Record<string, unknown>, path = "metadata"): void {
  for (const [key, value] of Object.entries(metadata)) {
    const normalised = key.toLowerCase().replace(/[_-]/g, "");
    if (FORBIDDEN_METADATA_KEYS.includes(normalised)) {
      throw new AppError(`Audit metadata must not contain "${key}".`, {
        code: "BAD_REQUEST",
        details: { path: `${path}.${key}` },
      });
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      assertSafeMetadata(value as Record<string, unknown>, `${path}.${key}`);
    }
  }
}

export interface RecordAuditEventInput {
  readonly eventType: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly entityRef?: string | null;
  readonly organisationId?: string | null;
  readonly result?: "success" | "failure";
  readonly actorType?: "user" | "system" | "automation";
  readonly actorUserId?: string | null;
  readonly requestId?: string | null;
  readonly metadata?: Record<string, unknown>;
}

/** Anything that can insert rows: the client or an open transaction. */
type AuditExecutor = Pick<Database, "insert">;

/**
 * Validates and shapes an audit row. Kept separate so a caller inside a
 * transaction can write the audit event atomically with the change it
 * describes.
 */
export function auditValues(input: RecordAuditEventInput) {
  const metadata = input.metadata ?? {};
  assertSafeMetadata(metadata);

  if (!input.entityId && !input.entityRef) {
    throw new AppError("Audit events need an entityId or an entityRef.", {
      code: "BAD_REQUEST",
    });
  }

  return {
    eventType: input.eventType,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    entityRef: input.entityRef ?? null,
    organisationId: input.organisationId ?? null,
    result: input.result ?? "success",
    actorType: input.actorType ?? "system",
    actorUserId: input.actorUserId ?? null,
    requestId: input.requestId ?? null,
    metadata,
  } as const;
}

export async function recordAuditEvent(
  db: AuditExecutor,
  input: RecordAuditEventInput,
): Promise<AuditEvent> {
  const [row] = await db.insert(auditEvents).values(auditValues(input)).returning();

  if (!row) throw new AppError("Audit insert returned no row.", { code: "INTERNAL" });
  return row;
}

/**
 * Audit trails are internal. No request handler may read them until an admin
 * console with its own permissions exists (P15).
 */
export async function listAuditEventsForEntity(
  db: Database,
  context: AccessContext,
  entityType: string,
  entityId: string,
  limit = 50,
): Promise<AuditEvent[]> {
  requireSystemContext(context, ["admin_console", "background_job", "authorisation"]);

  return db
    .select()
    .from(auditEvents)
    .where(
      and(eq(auditEvents.entityType, entityType), eq(auditEvents.entityId, entityId)),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export async function listAuditEventsBefore(
  db: Database,
  context: AccessContext,
  before: Date,
  limit = 100,
): Promise<AuditEvent[]> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  return db
    .select()
    .from(auditEvents)
    .where(lt(auditEvents.createdAt, before))
    .orderBy(desc(auditEvents.createdAt))
    .limit(Math.min(Math.max(limit, 1), 500));
}
