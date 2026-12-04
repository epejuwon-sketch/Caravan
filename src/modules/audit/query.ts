import "server-only";

import { and, desc, eq, gte, ilike, lt, lte, or, type SQL } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { auditEvents, users, type AuditResult } from "@/modules/database/schema";
import { requireReviewer } from "@/modules/review/authorisation";

/**
 * Audit reading.
 *
 * Two separate gates, never one:
 * - an organisation's own audit trail needs `organisation:view_audit`;
 * - the platform-wide trail needs the reviewer permission `audit.read`.
 *
 * Holding one never implies the other. Rows are read-only; nothing here
 * updates or deletes an event.
 */

/** Metadata keys that are minimised before an event leaves the server. */
const REDACTED_KEYS = [
  "email",
  "phone",
  "address",
  "registrationidentifier",
  "taxidentifier",
  "bankaccount",
  "accountnumber",
  "password",
  "passwordhash",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "session",
];

const REDACTED = "[redacted]";

function redactMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    const normalised = key.toLowerCase().replace(/[_-]/g, "");
    if (REDACTED_KEYS.includes(normalised)) {
      output[key] = REDACTED;
      continue;
    }
    output[key] =
      value && typeof value === "object" && !Array.isArray(value)
        ? redactMetadata(value as Record<string, unknown>)
        : value;
  }
  return output;
}

export interface AuditFilters {
  readonly organisationId?: string | undefined;
  readonly eventType?: string | undefined;
  readonly entityType?: string | undefined;
  readonly actorUserId?: string | undefined;
  readonly result?: AuditResult | undefined;
  readonly search?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly before?: { readonly createdAt: Date; readonly id: string } | undefined;
  readonly limit?: number | undefined;
}

export interface AuditEventView {
  readonly id: string;
  readonly eventType: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly entityRef: string | null;
  readonly organisationId: string | null;
  readonly result: AuditResult;
  readonly actorType: string;
  readonly actorUserId: string | null;
  readonly actorEmail: string | null;
  readonly requestId: string | null;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: string;
}

export interface AuditPage {
  readonly events: readonly AuditEventView[];
  readonly nextCursor: { readonly createdAt: string; readonly id: string } | null;
}

const MAX_LIMIT = 100;

function buildConditions(filters: AuditFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.organisationId) {
    conditions.push(eq(auditEvents.organisationId, filters.organisationId));
  }
  if (filters.eventType) {
    conditions.push(ilike(auditEvents.eventType, `%${filters.eventType}%`));
  }
  if (filters.entityType) {
    conditions.push(eq(auditEvents.entityType, filters.entityType));
  }
  if (filters.actorUserId) {
    conditions.push(eq(auditEvents.actorUserId, filters.actorUserId));
  }
  if (filters.result) {
    conditions.push(eq(auditEvents.result, filters.result));
  }
  if (filters.search) {
    const term = `%${filters.search}%`;
    const search = or(
      ilike(auditEvents.eventType, term),
      ilike(auditEvents.entityType, term),
      ilike(auditEvents.entityRef, term),
    );
    if (search) conditions.push(search);
  }
  if (filters.from) conditions.push(gte(auditEvents.createdAt, filters.from));
  if (filters.to) conditions.push(lte(auditEvents.createdAt, filters.to));
  if (filters.before) {
    const cursor = or(
      lt(auditEvents.createdAt, filters.before.createdAt),
      and(
        eq(auditEvents.createdAt, filters.before.createdAt),
        lt(auditEvents.id, filters.before.id),
      ),
    );
    if (cursor) conditions.push(cursor);
  }
  return conditions;
}

async function queryAudit(db: Database, filters: AuditFilters): Promise<AuditPage> {
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), MAX_LIMIT);
  const conditions = buildConditions(filters);

  const rows = await db
    .select({
      event: auditEvents,
      actorEmail: users.email,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    events: page.map(({ event, actorEmail }) => ({
      id: event.id,
      eventType: event.eventType,
      entityType: event.entityType,
      entityId: event.entityId,
      entityRef: event.entityRef,
      organisationId: event.organisationId,
      result: event.result,
      actorType: event.actorType,
      actorUserId: event.actorUserId,
      actorEmail,
      requestId: event.requestId,
      metadata: redactMetadata(event.metadata),
      createdAt: event.createdAt.toISOString(),
    })),
    nextCursor:
      rows.length > limit && last
        ? { createdAt: last.event.createdAt.toISOString(), id: last.event.id }
        : null,
  };
}

/** An organisation's own trail. Owner and administrator only. */
export async function listOrganisationAudit(
  db: Database,
  actor: Actor,
  organisationId: string,
  filters: Omit<AuditFilters, "organisationId"> = {},
): Promise<AuditPage> {
  await requireOrganisationPermission(
    db,
    actor,
    organisationId,
    "organisation:view_audit",
  );
  return queryAudit(db, { ...filters, organisationId });
}

/** The platform trail. Requires `audit.read`; an organisation filter is optional. */
export async function listPlatformAudit(
  db: Database,
  actor: Actor,
  filters: AuditFilters = {},
): Promise<AuditPage> {
  await requireReviewer(db, actor, "audit.read");
  return queryAudit(db, filters);
}

export interface AuditExport {
  readonly filename: string;
  readonly contentType: "text/csv";
  readonly body: string;
  readonly rows: number;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function toCsv(events: readonly AuditEventView[]): string {
  const header = [
    "created_at",
    "event_type",
    "result",
    "actor_type",
    "actor_user_id",
    "organisation_id",
    "entity_type",
    "entity_id",
    "request_id",
  ];
  const lines = events.map((event) =>
    [
      event.createdAt,
      event.eventType,
      event.result,
      event.actorType,
      event.actorUserId,
      event.organisationId,
      event.entityType,
      event.entityId,
      event.requestId,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...lines].join("\n");
}

/**
 * Exports a page of audit events. The export is itself an audited action, and
 * metadata is deliberately excluded from the CSV: a spreadsheet is harder to
 * control than the viewer.
 */
export async function exportOrganisationAudit(
  db: Database,
  actor: Actor,
  organisationId: string,
  filters: Omit<AuditFilters, "organisationId"> = {},
): Promise<AuditExport> {
  await requireOrganisationPermission(
    db,
    actor,
    organisationId,
    "organisation:view_audit",
  );
  const page = await queryAudit(db, { ...filters, organisationId, limit: MAX_LIMIT });
  await recordAuditEvent(db, {
    eventType: "audit.exported",
    entityType: "organisation",
    entityId: organisationId,
    organisationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { rows: page.events.length, scope: "organisation" },
  });
  return {
    filename: `caravan-audit-${organisationId.slice(0, 8)}.csv`,
    contentType: "text/csv",
    body: toCsv(page.events),
    rows: page.events.length,
  };
}

export async function exportPlatformAudit(
  db: Database,
  actor: Actor,
  filters: AuditFilters = {},
): Promise<AuditExport> {
  const reviewer = await requireReviewer(db, actor, "audit.read");
  if (!reviewer.permissions.includes("data.export")) {
    throw new AppError("This action requires the data.export permission.", {
      code: "FORBIDDEN",
      details: { permission: "data.export" },
    });
  }
  const page = await queryAudit(db, { ...filters, limit: MAX_LIMIT });
  await recordAuditEvent(db, {
    eventType: "audit.exported",
    entityType: "platform",
    entityRef: "audit",
    organisationId: filters.organisationId ?? null,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { rows: page.events.length, scope: "platform" },
  });
  return {
    filename: "caravan-audit-platform.csv",
    contentType: "text/csv",
    body: toCsv(page.events),
    rows: page.events.length,
  };
}
