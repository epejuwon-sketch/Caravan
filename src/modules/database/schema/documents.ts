import { sql } from "drizzle-orm";
import {
  bigint,
  char,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { documentUploadStatus, documentVerificationStatus } from "./enums";
import { organisations } from "./organisations";
import { documentCategories } from "./reference";
import { users } from "./users";

/**
 * Document metadata only. File bytes live in object storage that does not exist
 * yet; `storageKey` is nullable until a provider is configured and is treated as
 * a private column that no public query may select.
 */

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    ownerOrganisationId: uuid("owner_organisation_id").references(
      () => organisations.id,
      {
        onDelete: "cascade",
        onUpdate: "cascade",
      },
    ),
    categorySlug: varchar("category_slug", { length: 40 })
      .notNull()
      .references(() => documentCategories.slug, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    displayName: varchar("display_name", { length: 200 }).notNull(),
    storageProvider: varchar("storage_provider", { length: 40 }),
    storageKey: text("storage_key"),
    mimeType: varchar("mime_type", { length: 150 }),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    checksumSha256: char("checksum_sha256", { length: 64 }),
    uploadStatus: documentUploadStatus("upload_status").notNull().default("pending"),
    verificationStatus: documentVerificationStatus("verification_status")
      .notNull()
      .default("unverified"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("documents_owner_user_idx").on(table.ownerUserId, table.createdAt),
    index("documents_owner_organisation_idx").on(
      table.ownerOrganisationId,
      table.createdAt,
    ),
    check(
      "documents_single_owner",
      sql`num_nonnulls(${table.ownerUserId}, ${table.ownerOrganisationId}) = 1`,
    ),
    check(
      "documents_display_name_not_blank",
      sql`length(btrim(${table.displayName})) > 0`,
    ),
    check(
      "documents_size_non_negative",
      sql`${table.sizeBytes} is null or ${table.sizeBytes} >= 0`,
    ),
    check(
      "documents_checksum_format",
      sql`${table.checksumSha256} is null or ${table.checksumSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "documents_uploaded_requires_storage",
      sql`${table.uploadStatus} <> 'uploaded' or (${table.storageKey} is not null and ${table.storageProvider} is not null and ${table.sizeBytes} is not null)`,
    ),
    check(
      "documents_storage_key_not_blank",
      sql`${table.storageKey} is null or length(btrim(${table.storageKey})) > 0`,
    ),
  ],
);

export type DocumentRecord = typeof documents.$inferSelect;
export type NewDocumentRecord = typeof documents.$inferInsert;
