import { asc, count, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { aurielaConversations, aurielaMessages, organisations } from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';
import { isActiveOrganisationMember } from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import { AURIELA_LIMITS, type AurielaAnswer } from './contract';

export type ConversationSummary = {
  id: string;
  title: string;
  organisationId: string | null;
  organisationName: string | null;
  lastMessageAt: Date;
  createdAt: Date;
};

export type ConversationMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answer: AurielaAnswer | null;
  provider: string | null;
  model: string | null;
  latencyMs: number | null;
  usage: Record<string, number> | null;
  errorCode: string | null;
  createdAt: Date;
};

export type ConversationDetail = ConversationSummary & { messages: ConversationMessage[] };

export type ConversationFailure = {
  ok: false;
  code: 'invalid_input' | 'not_found' | 'conversation_full' | 'forbidden';
  message: string;
};

const NOT_FOUND: ConversationFailure = {
  ok: false,
  code: 'not_found',
  message: 'That conversation does not exist.',
};

/**
 * Conversations are private to the person who started them. An organisation
 * conversation is additionally unavailable once the owner is no longer an
 * active member of that organisation. Colleagues never see each other's threads.
 */
function canAccess(
  actor: Actor,
  conversation: { userId: string; organisationId: string | null },
): boolean {
  if (conversation.userId !== actor.userId) return false;
  if (conversation.organisationId) {
    return isActiveOrganisationMember(actor, conversation.organisationId);
  }
  return true;
}

export function deriveTitle(question: string): string {
  const cleaned = question.replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) return 'New conversation';
  return cleaned.length > 80 ? `${cleaned.slice(0, 77)}…` : cleaned;
}

export async function createConversation(
  db: AppDatabase,
  input: {
    actor: Actor;
    question: string;
    organisationId?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<{ ok: true; conversation: ConversationSummary } | ConversationFailure> {
  const now = input.now ?? new Date();
  const organisationId = input.organisationId ?? null;

  if (organisationId) {
    // Organisation context is only usable by an active member of that exact
    // organisation; changing the id in a request cannot reach another one.
    if (!isActiveOrganisationMember(input.actor, organisationId)) {
      return {
        ok: false,
        code: 'forbidden',
        message: 'You do not have access to that organisation.',
      };
    }
  }

  const [row] = await db
    .insert(aurielaConversations)
    .values({
      userId: input.actor.userId,
      organisationId,
      title: deriveTitle(input.question),
      createdAt: now,
      updatedAt: now,
      lastMessageAt: now,
    })
    .returning({
      id: aurielaConversations.id,
      title: aurielaConversations.title,
      organisationId: aurielaConversations.organisationId,
      lastMessageAt: aurielaConversations.lastMessageAt,
      createdAt: aurielaConversations.createdAt,
    });

  if (!row) {
    return { ok: false, code: 'invalid_input', message: 'The conversation could not be created.' };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'auriela.conversation_created',
    entityType: 'auriela_conversation',
    entityId: row.id,
    organisationId,
    metadata: { organisationScoped: Boolean(organisationId) },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    conversation: { ...row, organisationName: null },
  };
}

export async function listConversations(
  db: AppDatabase,
  actor: Actor,
  options: { limit?: number } = {},
): Promise<ConversationSummary[]> {
  const rows = await db
    .select({
      id: aurielaConversations.id,
      title: aurielaConversations.title,
      organisationId: aurielaConversations.organisationId,
      organisationName: organisations.name,
      lastMessageAt: aurielaConversations.lastMessageAt,
      createdAt: aurielaConversations.createdAt,
    })
    .from(aurielaConversations)
    .leftJoin(organisations, eq(aurielaConversations.organisationId, organisations.id))
    .where(eq(aurielaConversations.userId, actor.userId))
    .orderBy(desc(aurielaConversations.lastMessageAt))
    .limit(Math.min(options.limit ?? 20, 50));

  // A conversation whose organisation the user has left is not shown either.
  return rows.filter(
    (row) =>
      !row.organisationId ||
      actor.memberships.some(
        (membership) =>
          membership.organisationId === row.organisationId && membership.status === 'active',
      ),
  );
}

export async function loadConversation(
  db: AppDatabase,
  actor: Actor,
  conversationId: string,
  options: { messageLimit?: number } = {},
): Promise<{ ok: true; conversation: ConversationDetail } | ConversationFailure> {
  const [conversation] = await db
    .select({
      id: aurielaConversations.id,
      userId: aurielaConversations.userId,
      title: aurielaConversations.title,
      organisationId: aurielaConversations.organisationId,
      organisationName: organisations.name,
      lastMessageAt: aurielaConversations.lastMessageAt,
      createdAt: aurielaConversations.createdAt,
    })
    .from(aurielaConversations)
    .leftJoin(organisations, eq(aurielaConversations.organisationId, organisations.id))
    .where(eq(aurielaConversations.id, conversationId))
    .limit(1);

  if (!conversation || !canAccess(actor, conversation)) {
    return NOT_FOUND;
  }

  const messages = await db
    .select({
      id: aurielaMessages.id,
      role: aurielaMessages.role,
      content: aurielaMessages.content,
      answer: aurielaMessages.answer,
      provider: aurielaMessages.provider,
      model: aurielaMessages.model,
      latencyMs: aurielaMessages.latencyMs,
      usage: aurielaMessages.usage,
      errorCode: aurielaMessages.errorCode,
      createdAt: aurielaMessages.createdAt,
    })
    .from(aurielaMessages)
    .where(eq(aurielaMessages.conversationId, conversation.id))
    .orderBy(asc(aurielaMessages.createdAt), asc(aurielaMessages.id))
    .limit(options.messageLimit ?? 200);

  return {
    ok: true,
    conversation: {
      id: conversation.id,
      title: conversation.title,
      organisationId: conversation.organisationId,
      organisationName: conversation.organisationName,
      lastMessageAt: conversation.lastMessageAt,
      createdAt: conversation.createdAt,
      messages: messages.map((message) => ({
        ...message,
        answer: (message.answer as AurielaAnswer | null) ?? null,
        usage: (message.usage as Record<string, number> | null) ?? null,
      })),
    },
  };
}

/** Loads the most recent turns for prompt context. Never crosses a conversation. */
export async function loadContextMessages(
  db: AppDatabase,
  conversationId: string,
  limit = AURIELA_LIMITS.contextMessages,
): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  const rows = await db
    .select({ role: aurielaMessages.role, content: aurielaMessages.content })
    .from(aurielaMessages)
    .where(eq(aurielaMessages.conversationId, conversationId))
    .orderBy(desc(aurielaMessages.createdAt), desc(aurielaMessages.id))
    .limit(limit);

  return rows.reverse().map((row) => ({
    role: row.role,
    content: row.content.slice(0, AURIELA_LIMITS.contextMessageMaxLength),
  }));
}

export async function countMessages(db: AppDatabase, conversationId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(aurielaMessages)
    .where(eq(aurielaMessages.conversationId, conversationId));
  return Number(row?.value ?? 0);
}

export async function appendUserMessage(
  db: AppDatabase,
  input: { conversationId: string; content: string; now?: Date },
): Promise<ConversationMessage> {
  const now = input.now ?? new Date();
  const [row] = await db
    .insert(aurielaMessages)
    .values({
      conversationId: input.conversationId,
      role: 'user',
      content: input.content,
      createdAt: now,
    })
    .returning();

  if (!row) throw new Error('The message could not be stored.');

  await db
    .update(aurielaConversations)
    .set({ lastMessageAt: now, updatedAt: now })
    .where(eq(aurielaConversations.id, input.conversationId));

  return {
    id: row.id,
    role: 'user',
    content: row.content,
    answer: null,
    provider: null,
    model: null,
    latencyMs: null,
    usage: null,
    errorCode: null,
    createdAt: row.createdAt,
  };
}

export async function appendAssistantMessage(
  db: AppDatabase,
  input: {
    conversationId: string;
    content: string;
    answer: AurielaAnswer;
    provider: string;
    model: string;
    latencyMs: number;
    usage: Record<string, number>;
    now?: Date;
  },
): Promise<ConversationMessage> {
  const now = input.now ?? new Date();
  const [row] = await db
    .insert(aurielaMessages)
    .values({
      conversationId: input.conversationId,
      role: 'assistant',
      content: input.content,
      answer: input.answer as unknown as Record<string, unknown>,
      provider: input.provider,
      model: input.model,
      latencyMs: input.latencyMs,
      usage: input.usage,
      createdAt: now,
    })
    .returning();

  if (!row) throw new Error('The answer could not be stored.');

  await db
    .update(aurielaConversations)
    .set({ lastMessageAt: now, updatedAt: now })
    .where(eq(aurielaConversations.id, input.conversationId));

  return {
    id: row.id,
    role: 'assistant',
    content: row.content,
    answer: input.answer,
    provider: input.provider,
    model: input.model,
    latencyMs: input.latencyMs,
    usage: input.usage,
    errorCode: null,
    createdAt: row.createdAt,
  };
}

export async function deleteConversation(
  db: AppDatabase,
  input: { actor: Actor; conversationId: string; ipHash?: string | null },
): Promise<{ ok: true } | ConversationFailure> {
  const [conversation] = await db
    .select({
      id: aurielaConversations.id,
      userId: aurielaConversations.userId,
      organisationId: aurielaConversations.organisationId,
    })
    .from(aurielaConversations)
    .where(eq(aurielaConversations.id, input.conversationId))
    .limit(1);

  if (!conversation) return NOT_FOUND;

  // Only the person who started it can delete it, even inside an organisation.
  if (conversation.userId !== input.actor.userId) {
    return NOT_FOUND;
  }

  // Messages cascade with the conversation, so nothing is left behind.
  await db.delete(aurielaConversations).where(eq(aurielaConversations.id, conversation.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'auriela.conversation_deleted',
    entityType: 'auriela_conversation',
    entityId: conversation.id,
    organisationId: conversation.organisationId,
    metadata: { organisationScoped: Boolean(conversation.organisationId) },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

/** True when the actor still owns the conversation and may keep writing to it. */
export async function assertConversationAccess(
  db: AppDatabase,
  actor: Actor,
  conversationId: string,
): Promise<{ ok: true } | ConversationFailure> {
  const [conversation] = await db
    .select({
      userId: aurielaConversations.userId,
      organisationId: aurielaConversations.organisationId,
    })
    .from(aurielaConversations)
    .where(eq(aurielaConversations.id, conversationId))
    .limit(1);

  if (!conversation || !canAccess(actor, conversation)) return NOT_FOUND;
  return { ok: true };
}
