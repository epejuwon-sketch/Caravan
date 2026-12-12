import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';
import { aurielaMessageRole } from './enums';

/**
 * A conversation belongs to exactly one user and optionally to one organisation.
 * Organisation conversations are readable by active members of that organisation;
 * personal ones never are.
 */
export const aurielaConversations = pgTable(
  'auriela_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'cascade',
    }),
    title: text('title').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auriela_conversations_user_idx').on(t.userId, t.lastMessageAt),
    index('auriela_conversations_organisation_idx').on(t.organisationId, t.lastMessageAt),
    check('auriela_conversations_title_length', sql`length(${t.title}) between 1 and 160`),
  ],
);

/**
 * One turn of a conversation. Assistant rows keep the structured answer so the
 * interface can label verified facts, source notes and suggestions separately;
 * `content` is the plain-text rendering used for context and search.
 */
export const aurielaMessages = pgTable(
  'auriela_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => aurielaConversations.id, { onDelete: 'cascade' }),
    role: aurielaMessageRole('role').notNull(),
    content: text('content').notNull(),
    /** Structured answer for assistant turns: facts, source notes, suggestions, citations. */
    answer: jsonb('answer').$type<Record<string, unknown>>(),
    provider: text('provider'),
    model: text('model'),
    latencyMs: integer('latency_ms'),
    usage: jsonb('usage').$type<Record<string, number>>(),
    /** Redacted failure code when the provider could not answer. */
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auriela_messages_conversation_idx').on(t.conversationId, t.createdAt),
    check('auriela_messages_content_length', sql`length(${t.content}) between 1 and 8000`),
    check(
      'auriela_messages_assistant_requires_answer',
      sql`${t.role}::text <> 'assistant' or ${t.answer} is not null`,
    ),
  ],
);
