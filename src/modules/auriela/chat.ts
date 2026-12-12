import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import { aurielaAllowance, resolvePlanContexts } from '@/modules/billing/allowances';
import { consumeUsage, releaseUsage, usageSnapshot } from '@/modules/billing/usage';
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
import { retrieveOpportunityRecord, type RetrievalOutcome } from './retrieval';
import { recommendOpportunities, type RecommendationOutcome } from './recommendations';
import { buildCatalogueAnswer } from './catalogue-answer';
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
import type { RecommendationContext } from './contract';

export type ChatFailureCode =
  | 'invalid_input'
  | 'rate_limited'
  | 'not_found'
  | 'forbidden'
  | 'conversation_full'
  | 'plan_limit_reached'
  | 'provider_not_configured'
  | 'provider_unsupported'
  | 'credential_missing'
  | AurielaProviderFailureCode;

export type ChatOutcome =
  | {
      ok: true;
      conversationId: string;
      message: ConversationMessage;
      retrieval: RetrievalOutcome;
      /** The allowance this turn was charged against, as the counter sees it. */
      allowance: { used: number; limit: number | null };
    }
  | {
      ok: false;
      code: ChatFailureCode;
      message: string;
      retryAfterSeconds?: number;
      conversationId?: string;
      /** Set when a plan allowance stopped the question. */
      usage?: { used: number; limit: number };
      upgradeTo?: string | null;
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
  extra: {
    retryAfterSeconds?: number;
    conversationId?: string;
    usage?: { used: number; limit: number };
    upgradeTo?: string | null;
  } = {},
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

  // A question pinned to one record (a match explanation, an application, a
  // review or a provider account) needs a model. A free catalogue question does
  // not: without a provider it still returns real records, marked as a search.
  const catalogueFallback =
    !input.matchContext &&
    !input.applicationContext &&
    !input.reviewContext &&
    !input.providerContext;

  let activeProvider: FundingIntelligenceProvider | null = null;

  if (input.provider) {
    activeProvider = input.provider;
  } else {
    const availability = input.availability ?? getAurielaAvailability();
    if (availability.available) {
      const resolved = readAurielaConfig();
      if (resolved.ok) {
        activeProvider = resolved.provider;
      } else if (!catalogueFallback) {
        return failure(resolved.reason, unavailableMessage(resolved.reason));
      }
    } else if (!catalogueFallback) {
      return failure(availability.reason, unavailableMessage(availability.reason));
    }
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

  const userMessage = await appendUserMessage(input.db, {
    conversationId,
    content: question,
    now,
  });

  const pinnedOpportunityId =
    input.matchContext?.opportunityId ?? input.applicationContext?.opportunityId;

  // Retrieval runs before the allowance is touched. A catalogue search makes no
  // provider call, so it must not cost a turn; the reservation below still
  // happens before the provider is called, so two simultaneous questions cannot
  // both take the last turn of the allowance.
  const plan: RecommendationOutcome | null = pinnedOpportunityId
    ? null
    : await recommendOpportunities(input.db, {
        actor: input.actor,
        question,
        organisationId: input.organisationId ?? null,
        now,
      });

  const retrieval: RetrievalOutcome = plan
    ? {
        records: plan.records,
        matched: plan.matched,
        intent: plan.intent,
        strategy:
          plan.strategy === 'clarification'
            ? 'clarification'
            : plan.strategy === 'no_match'
              ? 'no_match'
              : plan.basis,
      }
    : await retrieveForRecord(input.db, pinnedOpportunityId as string, now);

  const answeredAt = new Date(now.getTime() + 1);

  const contexts = await resolvePlanContexts(input.db, {
    userId: input.actor.userId,
    organisationId: input.organisationId ?? null,
    now,
  });
  const allowance = aurielaAllowance(
    contexts,
    input.actor.userId,
    input.organisationId ?? null,
    now,
  );
  if (!activeProvider) {
    // No model is available, so CARAVAN answers from its own search. Nothing is
    // simulated, no turn is charged, and the answer says so in its own words.
    const answer = buildCatalogueAnswer(plan as RecommendationOutcome);

    const message = await appendAssistantMessage(input.db, {
      conversationId,
      content: renderAnswerText(answer),
      answer,
      provider: 'catalogue',
      model: 'deterministic-search',
      latencyMs: 0,
      usage: {},
      now: answeredAt,
    });

    await recordAuditEvent(input.db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'auriela.catalogue_answer',
      entityType: 'auriela_conversation',
      entityId: conversationId,
      metadata: {
        mode: 'catalogue',
        retrievalStrategy: retrieval.strategy,
        profileState: plan?.profileState ?? 'no_profile',
        basis: plan?.basis ?? 'catalogue',
        recommendations: answer.recommendations?.map((item) => item.opportunityId) ?? [],
      },
      ipHash: input.ipHash ?? null,
    });

    return {
      ok: true,
      conversationId,
      message,
      retrieval,
      allowance: await currentAllowanceUsage(input.db, allowance, now),
    };
  }

  const turnKey = `auriela:${userMessage.id}`;
  const reserved = await consumeUsage(input.db, {
    subject: allowance.subject,
    metric: 'auriela_turns',
    limit: allowance.limit,
    period: allowance.period,
    idempotencyKey: turnKey,
    metadata: { conversationId, shared: allowance.shared, plan: allowance.planCode },
    now,
  });

  if (!reserved.ok) {
    await recordAuditEvent(input.db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'auriela.plan_limit_reached',
      entityType: 'auriela_conversation',
      entityId: conversationId,
      metadata: {
        code: reserved.code,
        plan: allowance.planCode,
        ...(reserved.code === 'limit_reached'
          ? { used: reserved.used, limit: reserved.limit }
          : {}),
      },
      ipHash: input.ipHash ?? null,
    });

    if (reserved.code === 'not_included') {
      return failure('plan_limit_reached', 'AURIELA is not included in your current plan.', {
        conversationId,
      });
    }

    return failure(
      'plan_limit_reached',
      `Your plan includes ${reserved.limit} AURIELA turns per month and they are all used. The allowance resets at the start of your next billing period.`,
      { conversationId, usage: { used: reserved.used, limit: reserved.limit } },
    );
  }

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
      recommendations: toRecommendationContext(plan),
    },
  );

  if (!result.ok) {
    // Release the reservation: the provider produced nothing, so nothing is owed.
    await releaseUsage(input.db, { idempotencyKey: turnKey, now });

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

  // The model's answer is re-validated against the retrieved set, and CARAVAN's
  // own ranking is attached so the interface can render the same cards either
  // way. The model never supplies a recommendation.
  const answer = validateAnswer(
    { ...result.answer, mode: 'ai', recommendations: plan?.recommendations ?? [] },
    retrieval.records,
  );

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

  return {
    ok: true,
    conversationId,
    message,
    retrieval,
    allowance: { used: reserved.used, limit: reserved.limit },
  };
}

/**
 * What the model is told about CARAVAN's ranking: labels, verdicts and reasons,
 * never the applicant's profile values.
 */
function toRecommendationContext(plan: RecommendationOutcome | null): RecommendationContext | null {
  if (!plan || plan.recommendations.length === 0) return null;

  return {
    basis: plan.basis,
    profileState: plan.profileState,
    appliedFilters: plan.appliedFilters,
    items: plan.recommendations.map((recommendation) => ({
      opportunityId: recommendation.opportunityId,
      title: recommendation.title,
      eligibility: recommendation.eligibility
        ? {
            status: recommendation.eligibility.status,
            outcome: recommendation.eligibility.outcome,
            score: recommendation.eligibility.score,
            satisfied: recommendation.eligibility.satisfied,
            unmet: recommendation.eligibility.unmet,
            unknown: recommendation.eligibility.unknown,
            needsReview: recommendation.eligibility.needsReview,
            missingProfileFields: recommendation.eligibility.missingProfileFields,
          }
        : null,
      reasons: recommendation.reasons,
    })),
  };
}

/** The allowance as the counter sees it, read without charging a turn. */
async function currentAllowanceUsage(
  db: AppDatabase,
  allowance: {
    subject: { type: 'user' | 'organisation'; id: string };
    limit: number | null | undefined;
    period: { start: Date; end: Date };
  },
  now: Date,
): Promise<{ used: number; limit: number | null }> {
  const snapshot = await usageSnapshot(db, {
    subject: allowance.subject,
    metric: 'auriela_turns',
    limit: allowance.limit,
    period: allowance.period,
    now,
  });

  return { used: snapshot.used, limit: snapshot.limit === undefined ? 0 : snapshot.limit };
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
