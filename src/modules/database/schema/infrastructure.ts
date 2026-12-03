import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * Foundational schema only.
 *
 * Domain tables (users, organisations, opportunities, applications, billing)
 * belong to their designated stages. These two tables prove the migration
 * pipeline, constraint handling, foreign keys and transactional behaviour, and
 * record which schema version a deployment is running.
 */

export const schemaMetadata = pgTable(
  "schema_metadata",
  {
    key: varchar("key", { length: 64 }).primaryKey(),
    value: text("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("schema_metadata_key_format", sql`${table.key} ~ '^[a-z0-9_.]+$'`),
    check("schema_metadata_value_not_blank", sql`length(btrim(${table.value})) > 0`),
  ],
);

export const schemaMetadataHistory = pgTable(
  "schema_metadata_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: varchar("key", { length: 64 })
      .notNull()
      .references(() => schemaMetadata.key, { onDelete: "cascade" }),
    previousValue: text("previous_value"),
    newValue: text("new_value").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
    changedBy: varchar("changed_by", { length: 128 }).notNull().default("system"),
  },
  (table) => [
    index("schema_metadata_history_key_changed_at_idx").on(table.key, table.changedAt),
  ],
);
