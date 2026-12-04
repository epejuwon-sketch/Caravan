import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { actorType, auditResult } from "./enums";
import { users } from "./users";

/**
 * Append-only audit trail.
 *
 * `entityId` is intentionally not a foreign key: audit rows must survive the
 * deletion of the row they describe. `entityRef` covers entities that do not use
 * UUID primary keys, such as reference-table slugs.
 *
 * Metadata is size-limited and must never contain passwords, tokens or document
 * contents; the audit repository rejects those keys, the database enforces the
 * size and shape.
 *
 * `organisationId` is also not a foreign key: an organisation-scoped event must
 * remain readable after the organisation is archived or removed. The audit
 * viewer filters on it, and every organisation-scoped write records it.
 */

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorType: actorType("actor_type").notNull().default("system"),
    // Append-only history: a deleted user must not rewrite it, so no cascade.
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "no action",
      onUpdate: "cascade",
    }),
    eventType: varchar("event_type", { length: 100 }).notNull(),
    entityType: varchar("entity_type", { length: 60 }).notNull(),
    entityId: uuid("entity_id"),
    entityRef: varchar("entity_ref", { length: 120 }),
    organisationId: uuid("organisation_id"),
    result: auditResult("result").notNull().default("success"),
    requestId: varchar("request_id", { length: 100 }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_events_entity_idx").on(
      table.entityType,
      table.entityId,
      table.createdAt,
    ),
    index("audit_events_actor_idx").on(table.actorUserId, table.createdAt),
    index("audit_events_created_at_idx").on(table.createdAt),
    index("audit_events_organisation_idx").on(table.organisationId, table.createdAt),
    check(
      "audit_events_entity_present",
      sql`${table.entityId} is not null or ${table.entityRef} is not null`,
    ),
    check("audit_events_metadata_size", sql`pg_column_size(${table.metadata}) <= 4096`),
    check(
      "audit_events_metadata_is_object",
      sql`jsonb_typeof(${table.metadata}) = 'object'`,
    ),
    check(
      "audit_events_user_actor",
      sql`${table.actorType} <> 'user' or ${table.actorUserId} is not null`,
    ),
    check(
      "audit_events_event_type_format",
      sql`${table.eventType} ~ '^[a-z][a-z0-9_.]*$'`,
    ),
    check(
      "audit_events_entity_type_format",
      sql`${table.entityType} ~ '^[a-z][a-z0-9_]*$'`,
    ),
  ],
);

export type AuditEvent = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;
