import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  AURIELA_LIMITS,
  getAurielaAvailability,
  type ApplicationContext,
  type AurielaProviderFailureCode,
  type ReviewContext,
  type ProviderContext,
  type FundingIntelligenceProvider,
  type MatchContext,
} from './contract';
import { readAurielaConfig } from './config';
import {
  retrieveOpportunities,
  retrieveOpportunityRecord,
  type RetrievalOutcome,
} from './retrieval';
import {
  appendAssistantMessage,
  appendUserMessage,
  assertConversationAccess,
  countMessages,
  createConversation,
  loadContextMessages,
  type ConversationMessage,
} from './conversations';
import { renderAnswerText, validateAnswer } from './answer';

export type ChatFailureCode =
  | 'invalid_input'
  | 'rate_limited'
  | 'not_found'
  | 'forbidden'
  | 'conversation_full'
  | 'provider_not_configured'
  | 'provider_unsupported'
  | 'credential_missing'
  | AurielaProviderFailureCode;

export type ChatOutcome =
  | { ok: true; conversationId: string; message: ConversationMessage; retrieval: RetrievalOutcome }
  | {
      ok: false;
      code: ChatFailureCode;
      message: string;
      retryAfterSeconds?: number;
      conversationId?: string;
    };

export type AnswerQuestionInput = {
  db: AppDatabase;
  actor: Actor;
  question: string;
  /** Existing conversation, or null to start one from this question. */
  conversationId: string | null;
  organisationId?: string | null;
  ipHash?: string | null;
  now?: Date;
  /** Injected in tests. Production always resolves the configured provider. */
  provider?: FundingIntelligenceProvider;
  /** Set when the caller already established availability (page render). */
  availability?: ReturnType<typeof getAurielaAvailability>;
  /**
   * Set when explaining a deterministic evaluation. The record is loaded by id
   * rather than by free text, so the explanation cannot drift to another
   * programme, and the evaluation is passed to the model as authoritative.
   */
  matchContext?: MatchContext | null;
  /**
   * Set when the user is working inside one of their own applications. Only the
   * application the actor may read is loaded, and the record is fetched by id.
   */
  applicationContext?: ApplicationContext | null;
  /**
   * Set when the user is working inside an internal organisation review. The
   * caller builds it after checking access and filters private notes out.
   */
  reviewContext?: ReviewContext | null;
  /**
   * Set when the user is working inside a provider account. Built by the provider
   * module after access is resolved; internal notes are already filtered out.
   */
  providerContext?: ProviderContext | null;
};

function failure(
  code: ChatFailureCode,
  message: string,
  extra: { retryAfterSeconds?: number; conversationId?: string } = {},
): ChatOutcome {
  return { ok: false, code, message, ...extra };
}

/**
 * One question, one grounded answer.
 *
 * Order matters: authorise, rate limit, retrieve, then call the provider. The
 * provider never sees another user's data, and nothing is stored as an answer
 * unless the provider actually produced one.
 */
export async function answerQuestion(input: AnswerQuestionInput): Promise<ChatOutcome> {
  const now = input.now ?? new Date();
  const question = input.question.replace(/\s+/g, ' ').trim();

  if (question.length === 0) {
    return failure('invalid_input', 'Type a question first.');
  }
  if (question.length > AURIELA_LIMITS.questionMaxLength) {
    return failure(
      'invalid_input',
      `Keep the question under ${AURIELA_LIMITS.questionMaxLength.toLocaleString('en-NG')} characters.`,
    );
  }

  let activeProvider: FundingIntelligenceProvider;

  if (input.provider) {
    activeProvider = input.provider;
  } else {
    const availability = input.availability ?? getAurielaAvailability();
    if (!availability.available) {
      return failure(availability.reason, unavailableMessage(availability.reason));
    }
    const resolved = readAurielaConfig();
    if (!resolved.ok) {
      return failure(resolved.reason, unavailableMessage(resolved.reason));
    }
    activeProvider = resolved.provider;
  }

  const limit = await consumeRateLimit(input.db, RATE_LIMITS.aurielaMessage, input.actor.userId, {
    now,
  });
  if (!limit.allowed) {
    await recordAuditEvent(input.db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'auriela.rate_limited',
      entityType: 'auriela_conversation',
      entityId: input.conversationId,
      metadata: { rule: RATE_LIMITS.aurielaMessage.name, limit: limit.limit },
      ipHash: input.ipHash ?? null,
    });
    return failure('rate_limited', retryAfterMessage(limit), {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  let conversationId = input.conversationId;

  if (conversationId) {
    const access = await assertConversationAccess(input.db, input.actor, conversationId);
    if (!access.ok) return failure(access.code, access.message);

    const messageCount = await countMessages(input.db, conversationId);
    if (messageCount >= AURIELA_LIMITS.conversationMaxMessages) {
      return failure(
        'conversation_full',
        'This conversation is full. Start a new one to keep going.',
        { conversationId },
      );
    }
  } else {
    const created = await createConversation(input.db, {
      actor: input.actor,
      question,
      organisationId: input.organisationId,
      ipHash: input.ipHash,
      now,
    });
    if (!created.ok) return failure(created.code, created.message);
    conversationId = created.conversation.id;
  }

  // History is read before the new turn is written, so the model sees the
  // previous exchange rather than the question twice.
  const history = await loadContextMessages(input.db, conversationId);

  await appendUserMessage(input.db, { conversationId, content: question, now });

  const pinnedOpportunityId =
    input.matchContext?.opportunityId ?? input.applicationContext?.opportunityId;
  const retrieval = pinnedOpportunityId
    ? await retrieveForRecord(input.db, pinnedOpportunityId, now)
    : await retrieveOpportunities(input.db, question, { now });

  const result = await activeProvider.answer(
    {
      userId: input.actor.userId,
      organisationId: input.organisationId ?? undefined,
      locale: 'en-NG',
    },
    {
      question,
      history,
      records: retrieval.records,
      noMatches: !retrieval.matched,
      matchContext: input.matchContext ?? null,
      applicationContext: input.applicationContext ?? null,
      reviewContext: input.reviewContext ?? null,
      providerContext: input.providerContext ?? null,
    },
  );

  if (!result.ok) {
    await recordAuditEvent(input.db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'auriela.request_failed',
      entityType: 'auriela_conversation',
      entityId: conversationId,
      metadata: {
        provider: activeProvider.id,
        model: activeProvider.model,
        code: result.code,
        retryable: result.retryable,
        retrievalStrategy: retrieval.strategy,
      },
      ipHash: input.ipHash ?? null,
    });

    return failure(result.code, result.message, { conversationId });
  }

  const answer = validateAnswer(result.answer, retrieval.records);

  // The answer is written strictly after the question so a thread keeps its
  // order even when both rows land in the same millisecond.
  const answeredAt = new Date(now.getTime() + 1);

  const message = await appendAssistantMessage(input.db, {
    conversationId,
    content: renderAnswerText(answer),
    answer,
    provider: activeProvider.id,
    model: result.model,
    latencyMs: result.latencyMs,
    usage: result.usage,
    now: answeredAt,
  });

  await recordAuditEvent(input.db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'auriela.answer_generated',
    entityType: 'auriela_conversation',
    entityId: conversationId,
    metadata: {
      provider: activeProvider.id,
      model: result.model,
      latencyMs: result.latencyMs,
      usage: result.usage,
      retrievalStrategy: retrieval.strategy,
      retrieved: retrieval.records.map((record) => record.opportunityId),
      citations: answer.citations.map((citation) => citation.opportunityId),
      droppedCitations: answer.droppedCitations,
    },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, conversationId, message, retrieval };
}

/**
 * A match explanation or an application answer is grounded in exactly the record
 * the user is working on, so it cannot drift to another programme.
 */
async function retrieveForRecord(
  db: AppDatabase,
  opportunityId: string,
  now: Date,
): Promise<RetrievalOutcome> {
  const record = await retrieveOpportunityRecord(db, opportunityId, { now });
  return {
    records: record ? [record] : [],
    matched: record !== null,
    intent: { terms: [], countryCodes: [], fundingTypes: [], applicantTypes: [] },
    strategy: record ? 'filters_only' : 'no_match',
  };
}

export function unavailableMessage(
  reason: 'provider_not_configured' | 'provider_unsupported' | 'credential_missing',
): string {
  switch (reason) {
    case 'provider_not_configured':
      return 'AURIELA has no AI provider configured in this environment.';
    case 'provider_unsupported':
      return 'The configured AURIELA provider is not supported by this build.';
    case 'credential_missing':
      return 'The configured AURIELA provider has no credential available.';
  }
}
