/**
 * AURIELA inside the provider portal.
 *
 * The context is built only after provider access is resolved, and it carries
 * only what that member may already read: a member without review rights never
 * gets internal notes. The model drafts text for a human; it never records a
 * decision, releases one or sends a message.
 */
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { answerQuestion, type ChatOutcome } from '@/modules/auriela/chat';
import type { FundingIntelligenceProvider, ProviderContext } from '@/modules/auriela/contract';
import { loadProviderApplication } from './applications';

export type ProviderDraftOutcome =
  | { ok: true; conversationId: string; draft: string }
  | { ok: false; code: string; message: string };

function buildProviderContext(
  detail: NonNullable<Awaited<ReturnType<typeof loadProviderApplication>>>,
): ProviderContext {
  return {
    organisationName: detail.organisationName,
    programmeTitle: detail.access.opportunity.title,
    verificationStatus: detail.access.account.status,
    applicationStatus: detail.access.application.status,
    documentsProvided: detail.documents.map((document) => document.fileName),
    sharedMessages: detail.messages
      .filter((message) => message.visibility === 'shared')
      .map((message) => ({
        author: message.authorName ?? 'Unknown',
        kind: message.kind,
        body: message.body,
      })),
    decisions: detail.decisions.map((decision) => ({
      decision: decision.decision,
      released: decision.releasedAt !== null,
      explanation: decision.explanation,
    })),
    internalNotes: detail.messages
      .filter((message) => message.visibility === 'internal')
      .map((message) => ({ author: message.authorName ?? 'Unknown', body: message.body })),
    applicantView: false,
  };
}

async function askProvider(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    question: string;
    ipHash?: string | null;
    now: Date;
    provider?: FundingIntelligenceProvider;
  },
  detail: NonNullable<Awaited<ReturnType<typeof loadProviderApplication>>>,
): Promise<ProviderDraftOutcome> {
  const chat: ChatOutcome = await answerQuestion({
    db,
    actor: input.actor,
    question: input.question,
    conversationId: null,
    organisationId: detail.access.account.organisationId,
    ipHash: input.ipHash,
    now: input.now,
    provider: input.provider,
    providerContext: buildProviderContext(detail),
  });

  if (!chat.ok) return { ok: false, code: chat.code, message: chat.message };

  return {
    ok: true,
    conversationId: chat.conversationId,
    draft: (chat.message.answer?.answer ?? chat.message.content).slice(0, 4_000),
  };
}

async function guard(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string; now: Date },
): Promise<
  | { detail: NonNullable<Awaited<ReturnType<typeof loadProviderApplication>>> }
  | { error: ProviderDraftOutcome }
> {
  const detail = await loadProviderApplication(db, {
    actor: input.actor,
    applicationId: input.applicationId,
  });
  if (!detail) {
    return { error: { ok: false, code: 'not_found', message: 'Application not found.' } };
  }
  if (!detail.access.canReview) {
    return {
      error: {
        ok: false,
        code: 'forbidden',
        message: 'AURIELA provider assistance is available to members who may review applications.',
      },
    };
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.aurielaMessage, input.actor.userId, {
    now: input.now,
  });
  if (!limit.allowed) {
    return { error: { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) } };
  }

  return { detail };
}

/** Drafts an internal assessment summary. Returned, never saved. */
export async function draftProviderAssessmentSummary(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    ipHash?: string | null;
    now?: Date;
    provider?: FundingIntelligenceProvider;
  },
): Promise<ProviderDraftOutcome> {
  const now = input.now ?? new Date();
  const guarded = await guard(db, { actor: input.actor, applicationId: input.applicationId, now });
  if ('error' in guarded) return guarded.error;

  return askProvider(
    db,
    {
      actor: input.actor,
      applicationId: input.applicationId,
      question: `Draft an internal assessment summary for this application to "${guarded.detail.access.opportunity.title}". Use only the documents listed and the conversation in the record. Say plainly what information is missing. Do not record a decision.`,
      ipHash: input.ipHash,
      now,
      provider: input.provider,
    },
    guarded.detail,
  );
}

/** Drafts a message or information request for the applicant to review. */
export async function draftProviderMessage(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    intent: string;
    ipHash?: string | null;
    now?: Date;
    provider?: FundingIntelligenceProvider;
  },
): Promise<ProviderDraftOutcome> {
  const now = input.now ?? new Date();
  const guarded = await guard(db, { actor: input.actor, applicationId: input.applicationId, now });
  if ('error' in guarded) return guarded.error;

  const intent = input.intent.trim().slice(0, 500);
  if (intent.length < 3) {
    return { ok: false, code: 'validation', message: 'Say what the message should ask for.' };
  }

  return askProvider(
    db,
    {
      actor: input.actor,
      applicationId: input.applicationId,
      question: `Draft a short message to the applicant. The provider's intent: "${intent}". Use only facts in the record. Do not promise an outcome, a decision or a timeline that is not recorded. Leave a placeholder in square brackets for anything you do not know.`,
      ipHash: input.ipHash,
      now,
      provider: input.provider,
    },
    guarded.detail,
  );
}
