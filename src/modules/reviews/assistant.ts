/**
 * AURIELA inside the organisation review.
 *
 * The context is built only after the actor's access has been resolved, and it
 * carries only what that actor may already read: an applicant's context never
 * includes an internal note. The model can summarise and draft; it cannot record
 * an assessment, change a state or complete a review.
 */
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { answerQuestion, type ChatOutcome } from '@/modules/auriela/chat';
import type {
  ApplicationContext,
  FundingIntelligenceProvider,
  ReviewContext,
} from '@/modules/auriela/contract';
import { loadReviewDetail, type ReviewDetail } from './service';

export type ReviewDraftOutcome =
  | { ok: true; conversationId: string; draft: string }
  | { ok: false; code: string; message: string };

function buildReviewContext(detail: ReviewDetail, actorUserId: string): ReviewContext {
  const ownAssessments = detail.assessments.filter(
    (assessment) => assessment.reviewerUserId === actorUserId,
  );
  const ownVerdict = new Map(ownAssessments.map((a) => [a.criterionId, a]));

  return {
    reviewState: detail.review?.state ?? 'assigned',
    reviewStateLabel: detail.review?.stateLabel ?? 'Assigned',
    // The recommendation is internal. It is included only for a viewer who may
    // read internal records, which the detail already established.
    recommendation: detail.canReadInternal ? (detail.review?.recommendation ?? null) : null,
    criteria: detail.criteria.map((criterion) => {
      const own = ownVerdict.get(criterion.id);
      return {
        title: criterion.title,
        weight: criterion.weight,
        isRequired: criterion.isRequired,
        verdict: own?.verdict ?? null,
        note: own?.note ?? null,
      };
    }),
    visibleComments: detail.comments.map((comment) => ({
      author: comment.authorName ?? 'Unknown',
      kind: comment.kind,
      body: comment.body,
    })),
    coveragePercent: detail.scores.coverage.percent,
    complete: detail.scores.complete,
    applicantView: detail.viewer === 'applicant',
  };
}

function buildApplicationContext(detail: ReviewDetail): ApplicationContext {
  return {
    applicationId: detail.application.id,
    opportunityId: detail.application.opportunityId,
    opportunityTitle: detail.opportunityTitle,
    status: detail.application.status,
    statusLabel: detail.applicationStatusLabel,
    closesAt: null,
    deadlineTimezone: null,
    progress: {
      done: detail.checklistProgress.done,
      total: detail.checklistProgress.total,
      mandatoryOutstanding: 0,
    },
    checklist: [],
    notes: null,
    submissionRecorded: Boolean(
      detail.application.submittedAt && detail.application.externalReference,
    ),
  };
}

/**
 * Asks AURIELA to draft an internal review summary. The text is returned, not
 * saved: a human reviewer decides whether it becomes a note.
 */
export async function draftReviewSummary(
  db: AppDatabase,
  input: {
    actor: Actor;
    applicationId: string;
    ipHash?: string | null;
    now?: Date;
    provider?: FundingIntelligenceProvider;
  },
): Promise<ReviewDraftOutcome> {
  const now = input.now ?? new Date();

  const detail = await loadReviewDetail(db, {
    actor: input.actor,
    applicationId: input.applicationId,
  });
  if (!detail) return { ok: false, code: 'not_found', message: 'Application not found.' };

  if (!detail.canReadInternal) {
    return {
      ok: false,
      code: 'forbidden',
      message:
        'AURIELA review assistance is available to the organisation’s reviewers and managers.',
    };
  }
  if (!detail.isAssigned && !detail.canManageReviews) {
    return {
      ok: false,
      code: 'not_assigned',
      message: 'Only a reviewer assigned to this application can draft a review summary.',
    };
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.aurielaMessage, input.actor.userId, { now });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const question = `Draft an internal review summary for the application to "${detail.opportunityTitle}". Use only the criteria, verdicts and comments in the review record. Say plainly which criteria are unassessed. The summary is for a human reviewer to check before it is used.`;

  const chat: ChatOutcome = await answerQuestion({
    db,
    actor: input.actor,
    question,
    conversationId: null,
    organisationId: detail.organisationId,
    ipHash: input.ipHash,
    now,
    provider: input.provider,
    applicationContext: buildApplicationContext(detail),
    reviewContext: buildReviewContext(detail, input.actor.userId),
  });

  if (!chat.ok) return { ok: false, code: chat.code, message: chat.message };

  const draft = (chat.message.answer?.answer ?? chat.message.content).slice(0, 4_000);
  return { ok: true, conversationId: chat.conversationId, draft };
}
