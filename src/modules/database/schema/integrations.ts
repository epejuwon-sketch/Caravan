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

import { integrationCategory, integrationStatus } from "./enums";
import { users } from "./users";

/**
 * Operator-recorded integration state.
 *
 * The catalogue of providers lives in code (`src/modules/integrations/catalogue.ts`)
 * so a provider cannot exist in the database without a documented reason for
 * inclusion. This table stores only what an operator has established: the
 * lifecycle status, non-secret configuration facts, and the timestamps of real
 * checks.
 *
 * Secrets are never stored here. Credentials live in environment variables and
 * are read server-side; `configuration` is validated against a deny-list and a
 * size limit, so a pasted key is refused rather than persisted.
 *
 * The check constraint `integration_records_connected_requires_success` makes
 * "connected" impossible without a recorded successful test, even if a service
 * bug tried to set it.
 */
export const integrationRecords = pgTable(
  "integration_records",
  {
    provider: varchar("provider", { length: 60 }).primaryKey(),
    category: integrationCategory("category").notNull(),
    status: integrationStatus("status").notNull().default("NOT_CONFIGURED"),
    configuration: jsonb("configuration")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    configuredAt: timestamp("configured_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    lastErrorCategory: varchar("last_error_category", { length: 60 }),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    productionApprovedAt: timestamp("production_approved_at", { withTimezone: true }),
    productionApprovedByUserId: uuid("production_approved_by_user_id").references(
      () => users.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("integration_records_status_idx").on(table.status, table.category),
    check(
      "integration_records_configuration_size",
      sql`pg_column_size(${table.configuration}) <= 4096`,
    ),
    check(
      "integration_records_configuration_is_object",
      sql`jsonb_typeof(${table.configuration}) = 'object'`,
    ),
    check(
      "integration_records_connected_requires_success",
      sql`${table.status} <> 'CONNECTED' or ${table.lastSuccessAt} is not null`,
    ),
    check(
      "integration_records_error_not_blank",
      sql`${table.lastErrorCategory} is null or length(btrim(${table.lastErrorCategory})) > 0`,
    ),
    check(
      "integration_records_production_approval_complete",
      sql`(${table.productionApprovedAt} is null) = (${table.productionApprovedByUserId} is null)`,
    ),
  ],
);

export type IntegrationRecord = typeof integrationRecords.$inferSelect;
export type NewIntegrationRecord = typeof integrationRecords.$inferInsert;
