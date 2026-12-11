import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import { opportunities } from './funding';
import { eligibilityRequirements } from './funding';
import { aurielaConversations } from './auriela';
import { integrationClients } from './integration';
import {
  actorType,
  applicationStatus,
  checklistSource,
  documentCategory,
  documentStatus,
  eligibilityKind,
  notificationChannel,
} from './enums';

export const savedOpportunities = pgTable(
  'saved_opportunities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'cascade',
    }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('saved_opportunities_user_opportunity_key').on(t.userId, t.opportunityId),
    index('saved_opportunities_organisation_idx').on(t.organisationId),
  ],
);

/**
 * A user's or organisation's tracking record for pursuing an opportunity.
 * CARAVAN never submits an application to a funding provider on its own.
 */
export const applications = pgTable(
  'applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id, { onDelete: 'restrict' }),
    applicantUserId: uuid('applicant_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'cascade',
    }),
    status: applicationStatus('status').notNull().default('draft'),
    internalDeadlineAt: timestamp('internal_deadline_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /**
     * The applicant's own record of a submission. CARAVAN never submits, so this
     * reference is applicant-reported and is labelled that way in the interface.
     */
    externalReference: text('external_reference'),
    notes: text('notes'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('applications_applicant_idx').on(t.applicantUserId, t.status),
    index('applications_organisation_idx').on(t.organisationId, t.status),
    index('applications_opportunity_idx').on(t.opportunityId),
    // Reporting counts applications created inside a window, platform-wide.
    index('applications_created_idx').on(t.createdAt),
    // One active application per applicant scope and opportunity. Archiving frees
    // the slot because an archived record is history, not a competing pursuit.
    // Predicates key off archived_at rather than the enum value: PostgreSQL cannot
    // use a value added to an enum in the transaction that created this index.
    uniqueIndex('applications_personal_active_key')
      .on(t.opportunityId, t.applicantUserId)
      .where(
        sql`${t.organisationId} is null and ${t.deletedAt} is null and ${t.archivedAt} is null`,
      ),
    uniqueIndex('applications_organisation_active_key')
      .on(t.opportunityId, t.organisationId)
      .where(
        sql`${t.organisationId} is not null and ${t.deletedAt} is null and ${t.archivedAt} is null`,
      ),
    check(
      'applications_submitted_requires_timestamp',
      sql`${t.status}::text in ('draft', 'preparing', 'ready_for_review', 'withdrawn', 'archived') or ${t.submittedAt} is not null`,
    ),
    check(
      'applications_archived_requires_timestamp',
      sql`${t.status}::text <> 'archived' or ${t.archivedAt} is not null`,
    ),
  ],
);

/**
 * One line of an application's preparation checklist. Every item keeps the origin
 * it was created from, so a suggestion can never be presented as a provider rule.
 */
export const applicationChecklistItems = pgTable(
  'application_checklist_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    source: checklistSource('source').notNull(),
    /** Set when the item was generated from a published eligibility requirement. */
    requirementId: uuid('requirement_id').references(() => eligibilityRequirements.id, {
      onDelete: 'set null',
    }),
    /** Requirement kind at generation time; null for applicant-created tasks. */
    kind: eligibilityKind('kind'),
    /** Fingerprint of the requirement this item was generated from, for drift detection. */
    sourceFingerprint: text('source_fingerprint'),
    title: text('title').notNull(),
    detail: text('detail'),
    isMandatory: boolean('is_mandatory').notNull().default(false),
    isDone: boolean('is_done').notNull().default(false),
    doneAt: timestamp('done_at', { withTimezone: true }),
    /** The applicant's own saved answer, if this item is a question. */
    response: text('response'),
    responseUpdatedAt: timestamp('response_updated_at', { withTimezone: true }),
    /** An AURIELA draft. Never a saved answer until the applicant accepts it. */
    aiDraft: text('ai_draft'),
    aiDraftCreatedAt: timestamp('ai_draft_created_at', { withTimezone: true }),
    aiDraftConversationId: uuid('ai_draft_conversation_id').references(
      () => aurielaConversations.id,
      { onDelete: 'set null' },
    ),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('application_checklist_application_idx').on(t.applicationId, t.sortOrder),
    index('application_checklist_requirement_idx').on(t.requirementId),
    check(
      'application_checklist_requirement_source',
      sql`${t.source} <> 'opportunity_requirement' or ${t.requirementId} is not null`,
    ),
    check('application_checklist_title_length', sql`length(${t.title}) between 1 and 400`),
  ],
);

/** Metadata for stored documents. File bytes live in object storage, never in the database. */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'cascade',
    }),
    applicationId: uuid('application_id').references(() => applications.id, {
      onDelete: 'cascade',
    }),
    category: documentCategory('category').notNull().default('other'),
    description: text('description'),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageKey: text('storage_key'),
    checksumSha256: text('checksum_sha256'),
    /** 1 for a new document, previous version + 1 when uploaded as a revision. */
    version: integer('version').notNull().default(1),
    supersedesId: uuid('supersedes_id').references((): AnyPgColumn => documents.id, {
      onDelete: 'set null',
    }),
    status: documentStatus('status').notNull().default('pending_upload'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('documents_owner_idx').on(t.ownerUserId),
    index('documents_application_idx').on(t.applicationId),
    index('documents_organisation_idx').on(t.organisationId),
    index('documents_supersedes_idx').on(t.supersedesId),
    uniqueIndex('documents_storage_key_key').on(t.storageKey),
    check('documents_size_positive', sql`${t.sizeBytes} > 0`),
    check('documents_size_limit', sql`${t.sizeBytes} <= 26214400`),
    check('documents_version_positive', sql`${t.version} > 0`),
    check(
      'documents_description_length',
      sql`${t.description} is null or length(${t.description}) <= 600`,
    ),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channel: notificationChannel('channel').notNull().default('in_app'),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notifications_user_idx').on(t.userId, t.readAt, t.createdAt),
    // One "new sales enquiry" notification per staff member per enquiry, enforced
    // by the database so a retried submission cannot notify twice.
    uniqueIndex('notifications_sales_enquiry_key')
      .on(t.userId, t.entityId)
      .where(sql`${t.type} = 'sales.enquiry_received'`),
  ],
);

/**
 * Append-only audit trail. Metadata must never contain secrets, credentials or
 * full document contents — see docs/SECURITY.md.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorType: actorType('actor_type').notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /**
     * The integration principal behind a machine request. Null for human and
     * system events. Kept separate from `actorUserId` so an integration's own
     * activity can be reviewed and contained without guessing from metadata.
     */
    actorIntegrationId: uuid('actor_integration_id').references(() => integrationClients.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Salted hash of the request IP; raw addresses are not stored. */
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_events_entity_idx').on(t.entityType, t.entityId),
    index('audit_events_actor_idx').on(t.actorUserId, t.createdAt),
    index('audit_events_organisation_idx').on(t.organisationId, t.createdAt),
    // Platform activity reporting scans audit events by time across all actors.
    index('audit_events_created_idx').on(t.createdAt),
    // Integration monitoring reads one principal's events in time order.
    index('audit_events_integration_idx').on(t.actorIntegrationId, t.createdAt),
  ],
);

export type Application = typeof applications.$inferSelect;
export type ApplicationChecklistItem = typeof applicationChecklistItems.$inferSelect;
export type DocumentRecord = typeof documents.$inferSelect;
