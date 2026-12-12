import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import {
  AssessmentForm,
  AssignReviewerForm,
  CompleteReviewForm,
  DraftReviewSummaryForm,
  InformationRequestForm,
  InformationResponseForm,
  InternalNoteForm,
  RemoveReviewerForm,
  ReopenReviewForm,
} from '@/components/reviews/forms';
import { ScorePanel, WeightLegend } from '@/components/reviews/panels';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { loadReviewDetail } from '@/modules/reviews/service';
import {
  REVIEW_RECOMMENDATION_DESCRIPTIONS,
  REVIEW_RECOMMENDATION_LABELS,
  REVIEW_STATE_DESCRIPTIONS,
} from '@/modules/reviews/state';
import { getDb } from '@/server/db/client';
import type { ReviewAssessmentVerdict } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Internal review' };
export const dynamic = 'force-dynamic';

const VERDICT_LABELS: Record<ReviewAssessmentVerdict, string> = {
  meets: 'Meets',
  partially_meets: 'Partially meets',
  does_not_meet: 'Does not meet',
  unable_to_assess: 'Unable to assess',
};

export default async function ReviewDetailPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Internal reviews" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug, id } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/reviews/${id}`);
  }

  const { slug, id } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) notFound();

  const detail = await loadReviewDetail(db, {
    actor: viewer.context.actor,
    applicationId: id,
  });
  if (!detail || detail.organisationId !== organisation.id) notFound();

  const csrfToken = await getCsrfToken();
  const review = detail.review;
  const reviewerNames = Object.fromEntries(
    detail.reviewers.map((reviewer) => [reviewer.userId, reviewer.displayName]),
  );
  const activeReviewers = detail.reviewers.filter((reviewer) => reviewer.removedAt === null);
  const myUserId = activeReviewers.find((reviewer) => reviewer.isCurrentUser)?.userId;
  const myVerdicts = new Map(
    detail.assessments
      .filter((assessment) => assessment.reviewerUserId === myUserId)
      .map((assessment) => [assessment.criterionId, assessment]),
  );

  const informationRequests = detail.comments.filter((comment) => comment.kind === 'info_request');
  const otherComments = detail.comments.filter((comment) => comment.kind === 'note');
  const responses = detail.comments.filter((comment) => comment.kind === 'response');

  const canAssess = detail.isAssigned && review !== null && review.state !== 'completed';
  const completionBlocked = !review
    ? 'Start the review by assigning a reviewer.'
    : detail.scores.coverage.unassessedRequired.length > 0
      ? `Required criteria not yet assessed: ${detail.scores.coverage.unassessedRequired.join(', ')}.`
      : null;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">
          <Link
            href={`/organisations/${organisation.slug}/reviews`}
            className="hover:text-gold-300"
          >
            Review queue
          </Link>
        </p>
        <h1 className="font-display text-3xl text-cream">{detail.opportunityTitle}</h1>
        <p className="text-sm text-muted">
          {detail.providerName ?? 'Provider not stated'} ·{' '}
          <Link
            href={`/opportunities/${detail.opportunitySlug}`}
            className="text-gold-300 underline-offset-4 hover:underline"
          >
            View the published record
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Application status (your own record):</span>
          <Badge variant="muted">{detail.applicationStatusLabel}</Badge>
          <span className="ml-2 text-muted">Internal review:</span>
          <Badge variant="gold">{review?.stateLabel ?? 'Not started'}</Badge>
          {review?.recommendation ? (
            <Badge variant="warning">
              {REVIEW_RECOMMENDATION_LABELS[review.recommendation]} (internal)
            </Badge>
          ) : null}
        </div>
        <p className="max-w-3xl text-xs text-muted">
          {review
            ? REVIEW_STATE_DESCRIPTIONS[review.state]
            : 'Assigning a reviewer starts the internal review record.'}{' '}
          Completing a review records an internal recommendation only. It does not submit the
          application, change its status or contact the funding provider.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <FormSection
            title="Reviewers"
            description="Only an organisation administrator can assign or remove reviewers."
          >
            <ul className="divide-y divide-line text-sm">
              {detail.reviewers.length === 0 ? (
                <li className="py-2 text-muted">No reviewer assigned yet.</li>
              ) : (
                detail.reviewers.map((reviewer) => (
                  <li
                    key={reviewer.userId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <p className="text-cream">
                        {reviewer.displayName}
                        {reviewer.isCurrentUser ? (
                          <span className="ml-2 text-xs text-muted">(you)</span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted">
                        {reviewer.removedAt
                          ? `Removed ${reviewer.removedAt.toISOString().slice(0, 10)}`
                          : `Assigned ${reviewer.assignedAt.toISOString().slice(0, 10)}`}
                      </p>
                    </div>
                    {reviewer.removedAt === null && detail.canManageReviews ? (
                      <RemoveReviewerForm
                        csrfToken={csrfToken}
                        slug={organisation.slug}
                        applicationId={detail.application.id}
                        reviewerUserId={reviewer.userId}
                        reviewerName={reviewer.displayName}
                      />
                    ) : null}
                  </li>
                ))
              )}
            </ul>

            {detail.canManageReviews && review?.state !== 'completed' ? (
              <div className="mt-5 border-t border-line pt-4">
                <AssignReviewerForm
                  csrfToken={csrfToken}
                  slug={organisation.slug}
                  applicationId={detail.application.id}
                  members={detail.assignableMembers}
                />
              </div>
            ) : null}
          </FormSection>

          {detail.viewer === 'internal' ? (
            <FormSection
              title="Review criteria and assessments"
              description="Each reviewer’s verdict is recorded separately. A missing verdict stays missing."
            >
              {detail.criteria.length === 0 ? (
                <p className="text-sm text-muted">
                  No criteria configured yet.{' '}
                  {detail.canManageReviews ? (
                    <Link
                      href={`/organisations/${organisation.slug}/reviews/criteria`}
                      className="text-gold-300 underline-offset-4 hover:underline"
                    >
                      Configure the organisation’s criteria
                    </Link>
                  ) : null}
                </p>
              ) : (
                <div className="space-y-5">
                  {detail.criteria.map((criterion) => {
                    const verdicts = detail.assessments.filter(
                      (assessment) => assessment.criterionId === criterion.id,
                    );
                    return (
                      <div key={criterion.id} className="space-y-2">
                        <div>
                          <p className="text-sm text-cream">
                            {criterion.title}
                            <span className="ml-2 text-xs text-muted">
                              weight {criterion.weight} ·{' '}
                              {criterion.isRequired ? 'required' : 'optional'}
                            </span>
                          </p>
                          {criterion.description ? (
                            <p className="mt-1 text-xs text-muted">{criterion.description}</p>
                          ) : null}
                        </div>
                        {verdicts.length > 0 ? (
                          <ul className="space-y-1 text-xs">
                            {verdicts.map((verdict) => (
                              <li key={verdict.reviewerUserId} className="text-muted">
                                <span className="text-muted-strong">{verdict.reviewerName}:</span>{' '}
                                {VERDICT_LABELS[verdict.verdict]}
                                {verdict.note ? ` — ${verdict.note}` : ''}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-amber-200">Not assessed by any reviewer.</p>
                        )}
                        {canAssess ? (
                          <AssessmentForm
                            csrfToken={csrfToken}
                            slug={organisation.slug}
                            applicationId={detail.application.id}
                            criterion={criterion}
                            current={myVerdicts.get(criterion.id) ?? null}
                            disabled={false}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </FormSection>
          ) : null}

          <FormSection title="Internal score" description="Reported, not predicted.">
            <ScorePanel scores={detail.scores} reviewerNames={reviewerNames} />
            <div className="mt-4 border-t border-line pt-4">
              <WeightLegend />
            </div>
          </FormSection>

          <FormSection
            title="Conversation with the applicant"
            description="Information requests are shared with the applicant. Internal notes are not."
          >
            <div className="space-y-4">
              {informationRequests.length === 0 && otherComments.length === 0 ? (
                <p className="text-sm text-muted">Nothing recorded yet.</p>
              ) : null}

              {informationRequests.map((request) => {
                const replies = responses.filter((response) => response.parentId === request.id);
                return (
                  <div
                    key={request.id}
                    className="rounded-sm border border-amber-700/40 bg-amber-500/5 p-4"
                  >
                    <p className="text-xs tracking-wide text-amber-200 uppercase">
                      Information requested · shared with the applicant
                    </p>
                    <p className="mt-1 text-sm text-cream">{request.body}</p>
                    <p className="mt-1 text-xs text-muted">
                      Asked by {request.authorName ?? 'the organisation'} on{' '}
                      {request.createdAt.toISOString().slice(0, 10)}
                      {request.resolvedAt ? ' · answered' : ' · awaiting a reply'}
                    </p>
                    {replies.length > 0 ? (
                      <ul className="mt-3 space-y-2 border-t border-amber-700/30 pt-3">
                        {replies.map((reply) => (
                          <li key={reply.id} className="text-sm text-cream">
                            <span className="text-xs text-muted">
                              {reply.authorName ?? 'Applicant'} replied:{' '}
                            </span>
                            {reply.body}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {detail.isApplicant && !request.resolvedAt ? (
                      <InformationResponseForm
                        csrfToken={csrfToken}
                        slug={organisation.slug}
                        applicationId={detail.application.id}
                        parentId={request.id}
                      />
                    ) : null}
                  </div>
                );
              })}

              {otherComments.map((comment) => (
                <div key={comment.id} className="rounded-sm border border-line bg-ink-950/40 p-4">
                  <p className="text-xs tracking-wide text-muted uppercase">
                    Internal note · not visible to the applicant
                  </p>
                  <p className="mt-1 text-sm text-cream">{comment.body}</p>
                  <p className="mt-1 text-xs text-muted">
                    {comment.authorName ?? 'Unknown'} ·{' '}
                    {comment.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC
                  </p>
                </div>
              ))}
            </div>

            {detail.canReadInternal ? (
              <div className="mt-6 grid gap-6 border-t border-line pt-5 md:grid-cols-2">
                <div>
                  <h3 className="text-sm font-semibold text-cream">Add an internal note</h3>
                  <div className="mt-2">
                    <InternalNoteForm
                      csrfToken={csrfToken}
                      slug={organisation.slug}
                      applicationId={detail.application.id}
                    />
                  </div>
                </div>
                {review?.state !== 'completed' ? (
                  <div>
                    <h3 className="text-sm font-semibold text-cream">Ask for information</h3>
                    <div className="mt-2">
                      <InformationRequestForm
                        csrfToken={csrfToken}
                        slug={organisation.slug}
                        applicationId={detail.application.id}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </FormSection>
        </div>

        <aside className="space-y-6">
          <FormSection title="Application summary" description="Applicant-side preparation.">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Checklist</dt>
                <dd className="text-cream">
                  {detail.checklistProgress.done}/{detail.checklistProgress.total} done
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Documents</dt>
                <dd className="text-cream">{detail.documentCount}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Submission recorded</dt>
                <dd className="text-cream">
                  {detail.application.submittedAt ? 'Yes, by the applicant' : 'No'}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted">
              Documents stay with the applicant’s workspace. This page shows how many exist, not
              their contents.
            </p>
            {detail.canManageApplications ? (
              <div className="mt-4">
                <ButtonLink href={`/workspace/${detail.application.id}`} variant="secondary">
                  Open the workspace record
                </ButtonLink>
              </div>
            ) : null}
          </FormSection>

          {detail.canManageReviews ? (
            <FormSection
              title="Complete the review"
              description="Records an internal recommendation. Nothing is sent to the provider."
            >
              {review?.state === 'completed' ? (
                <div className="space-y-4">
                  <p className="text-sm text-cream">Recommendation: {review.recommendationLabel}</p>
                  <p className="text-xs text-muted">
                    {review.recommendation
                      ? REVIEW_RECOMMENDATION_DESCRIPTIONS[review.recommendation]
                      : null}
                  </p>
                  {review.summary ? (
                    <p className="text-sm whitespace-pre-line text-muted">{review.summary}</p>
                  ) : null}
                  <ReopenReviewForm
                    csrfToken={csrfToken}
                    slug={organisation.slug}
                    applicationId={detail.application.id}
                  />
                </div>
              ) : (
                <CompleteReviewForm
                  csrfToken={csrfToken}
                  slug={organisation.slug}
                  applicationId={detail.application.id}
                  disabled={completionBlocked !== null}
                  disabledReason={completionBlocked}
                />
              )}
            </FormSection>
          ) : null}

          {detail.canReadInternal ? (
            <FormSection title="AURIELA" description="Review preparation assistance.">
              <DraftReviewSummaryForm csrfToken={csrfToken} applicationId={detail.application.id} />
            </FormSection>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
