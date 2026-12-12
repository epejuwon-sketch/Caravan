/**
 * AURIELA inside the application workspace.
 *
 * The model receives the applicant's own preparation state plus the record's
 * published requirements. It never receives another applicant's data, and it
 * cannot change anything: a draft is stored in its own column and only becomes
 * the applicant's saved answer when they accept it.
 */
import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { applicationChecklistItems, applications } from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { answerQuestion, type ChatOutcome } from '@/modules/auriela/chat';
import type { ApplicationContext, FundingIntelligenceProvider } from '@/modules/auriela/contract';
import { findAccessibleApplication, loadApplicationDetail } from './applications';
import { APPLICATION_STATUS_LABELS, type ApplicationStatusValue } from './status';

function toContext(
  detail: NonNullable<Awaited<ReturnType<typeof loadApplicationDetail>>>,
): ApplicationContext {
  return {
    applicationId: detail.application.id,
    opportunityId: detail.opportunity.id,
    opportunityTitle: detail.opportunity.title,
    status: detail.application.status,
    statusLabel:
      APPLICATION_STATUS_LABELS[detail.application.status as ApplicationStatusValue] ??
      detail.application.status,
    closesAt: detail.opportunity.closesAt?.toISOString() ?? null,
    deadlineTimezone: detail.opportunity.deadlineTimezone,
    progress: {
      done: detail.progress.done,
      total: detail.progress.total,
      mandatoryOutstanding: detail.progress.mandatoryOutstanding,
    },
    checklist: detail.checklist.map((item) => ({
      title: item.title,
      source: item.source,
      mandatory: item.isMandatory,
      done: item.isDone,
      hasSavedResponse: Boolean(item.response && item.response.trim().length > 0),
    })),
    notes: detail.application.notes,
    submissionRecorded: Boolean(
      detail.application.submittedAt && detail.application.externalReference,
    ),
  };
}

export type DraftOutcome =
  | { ok: true; conversationId: string; draft: string }
  | { ok: false; code: string; message: string };

/**
 * Asks AURIELA for a draft answer to one checklist item. The draft is labelled as
 * generated and stays separate from the applicant's saved response.
 */
export async function draftChecklistResponse(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    itemId: string;
    ipHash?: string | null;
    now?: Date;
    provider?: FundingIntelligenceProvider;
  },
): Promise<DraftOutcome> {
  const now = input.now ?? new Date();

  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const [item] = await db
    .select({
      id: applicationChecklistItems.id,
      title: applicationChecklistItems.title,
      detail: applicationChecklistItems.detail,
    })
    .from(applicationChecklistItems)
    .where(
      and(
        eq(applicationChecklistItems.id, input.itemId),
        eq(applicationChecklistItems.applicationId, accessible.application.id),
      ),
    )
    .limit(1);

  if (!item) return { ok: false, code: 'not_found', message: 'Checklist item not found.' };

  const detail = await loadApplicationDetail(db, {
    actor: input.actor,
    applicationId: accessible.application.id,
    now,
  });
  if (!detail) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const question = `Draft a response for the checklist item "${item.title}" in my application to "${detail.opportunity.title}". The draft is for me to review and edit.`;

  const chat: ChatOutcome = await answerQuestion({
    db,
    actor: input.actor,
    question: question.slice(0, 500),
    conversationId: null,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash,
    now,
    provider: input.provider,
    applicationContext: toContext(detail),
  });

  if (!chat.ok) return { ok: false, code: chat.code, message: chat.message };

  const draft = (chat.message.answer?.answer ?? chat.message.content).slice(0, 6000);

  await db
    .update(applicationChecklistItems)
    .set({
      aiDraft: draft,
      aiDraftCreatedAt: now,
      aiDraftConversationId: chat.conversationId,
      updatedAt: now,
    })
    .where(eq(applicationChecklistItems.id, item.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.draft_generated',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { itemId: item.id, conversationId: chat.conversationId },
  });

  return { ok: true, conversationId: chat.conversationId, draft };
}

/** Copies a reviewed draft into the applicant's saved response. */
export async function acceptDraft(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    itemId: string;
    editedResponse?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const now = input.now ?? new Date();
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const [item] = await db
    .select({ id: applicationChecklistItems.id, aiDraft: applicationChecklistItems.aiDraft })
    .from(applicationChecklistItems)
    .where(
      and(
        eq(applicationChecklistItems.id, input.itemId),
        eq(applicationChecklistItems.applicationId, accessible.application.id),
      ),
    )
    .limit(1);

  if (!item) return { ok: false, code: 'not_found', message: 'Checklist item not found.' };
  if (!item.aiDraft)
    return { ok: false, code: 'no_draft', message: 'There is no draft to accept.' };

  const response = (input.editedResponse?.trim() || item.aiDraft).slice(0, 5000);

  await db
    .update(applicationChecklistItems)
    .set({ response, responseUpdatedAt: now, aiDraft: null, updatedAt: now })
    .where(eq(applicationChecklistItems.id, item.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'application.draft_accepted',
    entityType: 'application',
    entityId: accessible.application.id,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: { itemId: item.id, edited: Boolean(input.editedResponse?.trim()) },
  });

  return { ok: true };
}

export async function discardDraft(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; itemId: string; now?: Date },
): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  await db
    .update(applicationChecklistItems)
    .set({ aiDraft: null, aiDraftCreatedAt: null, aiDraftConversationId: null })
    .where(
      and(
        eq(applicationChecklistItems.id, input.itemId),
        eq(applicationChecklistItems.applicationId, accessible.application.id),
      ),
    );

  return { ok: true };
}

export type ApplicationChatOutcome =
  { ok: true; conversationId: string } | { ok: false; code: string; message: string };

/**
 * A general "help me prepare" question about one application. The answer is
 * stored as an AURIELA conversation the applicant can read and audit.
 */
export async function askAboutApplication(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    question: string;
    ipHash?: string | null;
    now?: Date;
    provider?: FundingIntelligenceProvider;
  },
): Promise<ApplicationChatOutcome> {
  const now = input.now ?? new Date();

  const accessible = await findAccessibleApplication(db, input.actor, input.applicationId, {
    permission: 'manage',
  });
  if (!accessible) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const limit = await consumeRateLimit(db, RATE_LIMITS.applicationWrite, input.actor.userId, {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const detail = await loadApplicationDetail(db, {
    actor: input.actor,
    applicationId: accessible.application.id,
    now,
  });
  if (!detail) return { ok: false, code: 'not_found', message: 'Application not found.' };

  const chat = await answerQuestion({
    db,
    actor: input.actor,
    question: input.question,
    conversationId: null,
    organisationId: accessible.application.organisationId,
    ipHash: input.ipHash,
    now,
    provider: input.provider,
    applicationContext: toContext(detail),
  });

  if (!chat.ok) return { ok: false, code: chat.code, message: chat.message };
  return { ok: true, conversationId: chat.conversationId };
}

/** Re-reads an application's owner, used by the workspace actions for audit scope. */
export async function applicationOwner(
  db: AppDatabase,
  applicationId: string,
): Promise<{ organisationId: string | null } | null> {
  const [row] = await db
    .select({ organisationId: applications.organisationId })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);
  return row ?? null;
}
