import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { eligibilityEvaluations, type ApplicantProfile } from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import { answerQuestion, type ChatOutcome } from '@/modules/auriela/chat';
import type { MatchContext } from '@/modules/auriela/contract';
import { loadProfile } from '@/modules/profiles/service';
import { listSavedOpportunityIds } from '@/modules/workspace/saved';
import {
  evaluateCandidates,
  evaluateOpportunityBySlug,
  type MatchFilters,
  type MatchResult,
} from './recommend';

export type MatchView =
  | { status: 'no_profile' }
  | { status: 'matching_disabled'; profile: ApplicantProfile }
  | {
      status: 'ok';
      profile: ApplicantProfile;
      results: MatchResult[];
      savedOpportunityIds: string[];
      evaluatedAt: Date;
    };

/**
 * Read-only recommendation view. Nothing is written on a page render: an
 * evaluation becomes a saved record only when the applicant asks for it.
 */
export async function loadMatchView(
  db: AppDatabase,
  actor: Actor,
  options: {
    organisationId?: string | null;
    filters?: MatchFilters;
    now?: Date;
  } = {},
): Promise<MatchView> {
  const now = options.now ?? new Date();
  const organisationId = options.organisationId ?? null;

  const profile = await loadProfile(db, actor, organisationId);
  if (!profile) return { status: 'no_profile' };
  if (!profile.matchingEnabled) return { status: 'matching_disabled', profile };

  const results = await evaluateCandidates(db, profile, { now, filters: options.filters });
  const savedOpportunityIds = await listSavedOpportunityIds(
    db,
    actor.userId,
    results.map((result) => result.opportunity.id),
  );

  return { status: 'ok', profile, results, savedOpportunityIds, evaluatedAt: now };
}

export type MatchDetailView =
  | { status: 'no_profile' }
  | { status: 'matching_disabled'; profile: ApplicantProfile }
  | { status: 'not_found' }
  | {
      status: 'ok';
      profile: ApplicantProfile;
      result: MatchResult;
      isSaved: boolean;
      isSavedOpportunity: boolean;
      explanationConversationId: string | null;
    };

export async function loadMatchDetail(
  db: AppDatabase,
  actor: Actor,
  slug: string,
  options: { organisationId?: string | null; now?: Date } = {},
): Promise<MatchDetailView> {
  const now = options.now ?? new Date();
  const organisationId = options.organisationId ?? null;

  const profile = await loadProfile(db, actor, organisationId);
  if (!profile) return { status: 'no_profile' };

  const result = await evaluateOpportunityBySlug(db, profile, slug, { now });
  if (!result) return { status: 'not_found' };

  const [stored] = await db
    .select({
      id: eligibilityEvaluations.id,
      explanationConversationId: eligibilityEvaluations.explanationConversationId,
    })
    .from(eligibilityEvaluations)
    .where(
      and(
        eq(eligibilityEvaluations.profileId, profile.id),
        eq(eligibilityEvaluations.opportunityId, result.opportunity.id),
      ),
    )
    .limit(1);

  if (!profile.matchingEnabled) return { status: 'matching_disabled', profile };

  const savedOpportunityIds = await listSavedOpportunityIds(db, actor.userId, [
    result.opportunity.id,
  ]);

  return {
    status: 'ok',
    profile,
    result,
    isSaved: Boolean(stored),
    isSavedOpportunity: savedOpportunityIds.length > 0,
    explanationConversationId: stored?.explanationConversationId ?? null,
  };
}

export function toMatchContext(result: MatchResult): MatchContext {
  return {
    opportunityId: result.opportunity.id,
    opportunityTitle: result.opportunity.title,
    outcome: result.evaluation.outcome,
    score: result.evaluation.score,
    requirements: result.evaluation.verdicts.map((verdict) => ({
      label: verdict.label,
      kind: verdict.kind,
      mandatory: verdict.isMandatory || verdict.isExclusion,
      status: verdict.status,
      reason: verdict.reason,
    })),
    suggestedProfileFields: result.evaluation.suggestedProfileFields,
  };
}

export type SaveMatchOutcome =
  | { ok: true; evaluatedAt: Date }
  | { ok: false; code: 'not_found' | 'expired' | 'rate_limited'; message: string };

/** Stores the evaluation so it appears under saved matches. Idempotent. */
export async function saveMatch(
  db: AppDatabase,
  input: {
    actor: Actor;
    profile: ApplicantProfile;
    slug: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<SaveMatchOutcome> {
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(db, RATE_LIMITS.eligibilityRefresh, input.actor.userId, {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const result = await evaluateOpportunityBySlug(db, input.profile, input.slug, {
    now,
    persist: true,
  });
  if (!result)
    return { ok: false, code: 'not_found', message: 'That opportunity is not published.' };
  if (result.expired) {
    return {
      ok: false,
      code: 'expired',
      message: 'This opportunity has closed, so it cannot be saved as a match.',
    };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'match.saved',
    entityType: 'eligibility_evaluation',
    entityId: result.opportunity.id,
    organisationId: input.profile.organisationId,
    ipHash: input.ipHash ?? null,
    metadata: {
      profileId: input.profile.id,
      outcome: result.evaluation.outcome,
      score: result.evaluation.score,
    },
  });

  return { ok: true, evaluatedAt: result.evaluation.evaluatedAt };
}

export type ExplainMatchOutcome =
  { ok: true; conversationId: string } | { ok: false; code: string; message: string };

/**
 * Asks AURIELA to explain a stored evaluation. The deterministic result is
 * computed here and passed in; AURIELA never decides eligibility.
 */
export async function explainMatch(
  db: AppDatabase,
  input: {
    actor: Actor;
    profile: ApplicantProfile;
    slug: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ExplainMatchOutcome> {
  const now = input.now ?? new Date();

  const result = await evaluateOpportunityBySlug(db, input.profile, input.slug, {
    now,
    persist: true,
  });
  if (!result) {
    return { ok: false, code: 'not_found', message: 'That opportunity is not published.' };
  }
  if (result.expired) {
    return {
      ok: false,
      code: 'expired',
      message: 'This opportunity has closed, so there is nothing left to explain.',
    };
  }

  const question = `Why does "${result.opportunity.title}" match my profile?`;

  const chat: ChatOutcome = await answerQuestion({
    db,
    actor: input.actor,
    question: question.slice(0, 500),
    conversationId: null,
    organisationId: input.profile.organisationId,
    ipHash: input.ipHash,
    now,
    matchContext: toMatchContext(result),
  });

  if (!chat.ok) {
    return { ok: false, code: chat.code, message: chat.message };
  }

  await db
    .update(eligibilityEvaluations)
    .set({ explanationConversationId: chat.conversationId, updatedAt: now })
    .where(
      and(
        eq(eligibilityEvaluations.profileId, input.profile.id),
        eq(eligibilityEvaluations.opportunityId, result.opportunity.id),
      ),
    );

  return { ok: true, conversationId: chat.conversationId };
}
