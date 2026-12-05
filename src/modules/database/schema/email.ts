import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * Delivery record for transactional email.
 *
 * It answers "did we send it, through what, and did it work" without storing a
 * subject, a body or a full address: the recipient is kept as a digest so the
 * table cannot be turned into a mailing list or a leak of personal data.
 */

export const emailDeliveryStatus = pgEnum("email_delivery_status", [
  "sent",
  "failed",
  "skipped",
]);

export const emailDeliveries = pgTable(
  "email_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purpose: varchar("purpose", { length: 40 }).notNull(),
    recipientHash: char("recipient_hash", { length: 64 }).notNull(),
    provider: varchar("provider", { length: 32 }).notNull(),
    status: emailDeliveryStatus("status").notNull(),
    errorCode: varchar("error_code", { length: 64 }),
    attempts: integer("attempts").notNull().default(0),
    providerMessageId: varchar("provider_message_id", { length: 128 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("email_deliveries_created_idx").on(table.createdAt),
    index("email_deliveries_purpose_status_idx").on(table.purpose, table.status),
    check("email_deliveries_attempts_non_negative", sql`${table.attempts} >= 0`),
    check(
      "email_deliveries_failure_has_code",
      sql`(${table.status} = 'failed' and ${table.errorCode} is not null) or ${table.status} <> 'failed'`,
    ),
  ],
);
