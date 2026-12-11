import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import {
  AddMissingRequirementsForm,
  AddTaskForm,
  ChecklistItemForm,
  DeleteApplicationForm,
  DraftActions,
  NotesForm,
  StatusForm,
  UploadDocumentForm,
} from '@/components/workspace/forms';
import { InformationResponseForm } from '@/components/reviews/forms';
import { ApplicantProviderReplyForm } from '@/components/provider/forms';
import { DeadlineChip, DocumentRow, StatusBadge } from '@/components/workspace/panels';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { loadApplicationDetail } from '@/modules/workspace/applications';
import { loadReviewDetail } from '@/modules/reviews/service';
import {
  loadApplicantProviderActivity,
  PROVIDER_DECISION_LABELS,
} from '@/modules/provider/applications';
import { deadlineLabel, deadlineState, remainingLabel } from '@/modules/workspace/deadlines';
import {
  CHECKLIST_SOURCE_HINTS,
  CHECKLIST_SOURCE_LABELS,
  documentCategoryLabel,
} from '@/modules/workspace/labels';
import { isQuestionKind } from '@/modules/workspace/checklist';
import {
  APPLICATION_STATUS_DESCRIPTIONS,
  type ApplicationStatusValue,
} from '@/modules/workspace/status';
import { VERDICT_LABELS } from '@/modules/eligibility/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Application' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return (
      <div className="container-page py-12">
        <p className="text-sm text-muted">
          The workspace is unavailable because this environment has no database configured.
        </p>
      </div>
    );
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/workspace');
  }

  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const now = new Date();
  const db = getDb();
  const detail = await loadApplicationDetail(db, {
    actor: viewer.context.actor,
    applicationId: id,
    now,
  });

  // An application belonging to someone else is indistinguishable from a missing one.
  if (!detail) notFound();

  const csrfToken = await getCsrfToken();

  const {
    application,
    opportunity,
    checklist,
    progress,
    drift,
    missing,
    documents,
    evaluation,
    nextStatuses,
    canManage,
  } = detail;

  const organisationMessages = application.organisationId
    ? await (async () => {
        const review = await loadReviewDetail(db, {
          actor: viewer.context.actor,
          applicationId: application.id,
        });
        if (!review) return [];
        const requests = review.comments.filter((comment) => comment.kind === 'info_request');
        return requests.map((request) => ({
          ...request,
          replies: review.comments.filter(
            (comment) => comment.kind === 'response' && comment.parentId === request.id,
          ),
        }));
      })()
    : [];

  const providerActivity = await loadApplicantProviderActivity(db, {
    actor: viewer.context.actor,
    applicationId: application.id,
  });

  const deadline = deadlineState(opportunity.closesAt, now);
  const driftByItem = new Map(drift.map((entry) => [entry.itemId, entry]));
  const status = application.status as ApplicationStatusValue;

  return (
    <div className="container-page space-y-10 py-12">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/workspace" className="hover:text-gold-200">
          Workspace
        </Link>{' '}
        / <span className="text-muted-strong">{opportunity.title}</span>
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={application.status} />
          <DeadlineChip
            closesAt={opportunity.closesAt}
            timeZone={opportunity.deadlineTimezone}
            now={now}
          />
          {opportunity.verificationStatus !== 'verified' ? (
            <Badge variant="warning">Verification {opportunity.verificationStatus}</Badge>
          ) : null}
        </div>
        <h1 className="font-display text-3xl text-cream">{opportunity.title}</h1>
        <p className="max-w-3xl text-sm text-muted">
          {opportunity.providerName ?? 'Provider not recorded'}
          {opportunity.summary ? ` · ${opportunity.summary}` : ''}
        </p>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <Link
            href={`/opportunities/${opportunity.slug}`}
            className="text-gold-300 hover:text-gold-200"
          >
            Read the published record
          </Link>
          <a
            href={opportunity.officialUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="text-gold-300 hover:text-gold-200"
          >
            Official application page
          </a>
          {opportunity.sourceName ? (
            <span className="text-muted">
              Source: {opportunity.sourceName}
              {opportunity.sourceUrl ? (
                <>
                  {' · '}
                  <a
                    href={opportunity.sourceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-gold-300 hover:text-gold-200"
                  >
                    original publication
                  </a>
                </>
              ) : null}
            </span>
          ) : null}
        </div>
        <p className="text-xs text-muted">{APPLICATION_STATUS_DESCRIPTIONS[status]}</p>
      </header>

      {!detail.opportunityVisible ? (
        <div className="rounded-sm border border-amber-700/50 bg-amber-500/10 p-4 text-sm text-amber-100">
          This opportunity is no longer published. Your application, checklist and documents are
          kept exactly as they are, but the record cannot be re-evaluated or recommended.
        </div>
      ) : null}

      {deadline === 'past' ? (
        <div className="rounded-sm border border-red-800/50 bg-red-500/10 p-4 text-sm text-red-100">
          The provider&rsquo;s closing date has passed ({remainingLabel(opportunity.closesAt, now)}
          ). You can still keep the work for your records or for a future round.
        </div>
      ) : null}

      <section aria-labelledby="progress-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="progress-heading" className="font-display text-xl text-cream">
            Preparation progress
          </h2>
          <p className="text-xs text-muted">
            {progress.done} of {progress.total} checklist items done ·{' '}
            {progress.mandatoryOutstanding} mandatory outstanding
          </p>
        </div>
        <div
          className="h-2 w-full overflow-hidden rounded-sm bg-ink-800"
          role="progressbar"
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Checklist completion"
        >
          <div className="h-full bg-gold-500" style={{ width: `${progress.percent}%` }} />
        </div>
        {progress.total === 0 ? (
          <p className="text-xs text-muted">
            This record states no requirements, so there is nothing on the checklist yet. Add your
            own tasks below — they are labelled as yours, not as provider requirements.
          </p>
        ) : null}
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-10">
          <section aria-labelledby="checklist-heading" className="space-y-4">
            <h2 id="checklist-heading" className="font-display text-xl text-cream">
              Checklist
            </h2>

            {missing.length > 0 ? (
              <div className="space-y-2 rounded-sm border border-line bg-ink-900/60 p-4">
                <p className="text-sm text-cream">
                  The record states {missing.length} requirement{missing.length === 1 ? '' : 's'}{' '}
                  that your checklist does not cover yet. These were added to the record after you
                  started.
                </p>
                <ul className="list-disc pl-5 text-xs text-muted">
                  {missing.map((requirement) => (
                    <li key={requirement.id}>{requirement.label}</li>
                  ))}
                </ul>
                {canManage ? (
                  <AddMissingRequirementsForm
                    csrfToken={csrfToken}
                    applicationId={application.id}
                    count={missing.length}
                  />
                ) : null}
              </div>
            ) : null}

            {checklist.length === 0 ? (
              <p className="text-sm text-muted">
                No items yet. Add your own task below to start tracking preparation.
              </p>
            ) : (
              <ul className="space-y-3">
                {checklist.map((item) => {
                  const driftEntry = driftByItem.get(item.id);
                  return (
                    <li
                      key={item.id}
                      className="space-y-3 rounded-sm border border-line bg-ink-900 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <p
                            className={`text-sm ${item.isDone ? 'text-muted line-through' : 'text-cream'}`}
                          >
                            {item.title}
                          </p>
                          <p className="text-xs text-muted">
                            {CHECKLIST_SOURCE_LABELS[item.source]}
                            {item.isMandatory ? ' · required by the record' : ''}
                          </p>
                        </div>
                        <Badge
                          variant={
                            item.isDone ? 'positive' : item.isMandatory ? 'warning' : 'muted'
                          }
                        >
                          {item.isDone ? 'Done' : item.isMandatory ? 'Outstanding' : 'Optional'}
                        </Badge>
                      </div>

                      {item.detail ? (
                        <p className="text-xs text-muted-strong">{item.detail}</p>
                      ) : null}
                      <p className="text-xs text-muted">{CHECKLIST_SOURCE_HINTS[item.source]}</p>

                      {driftEntry ? (
                        <p className="rounded-sm border border-amber-700/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                          {driftEntry.state === 'removed'
                            ? 'This requirement is no longer stated in the record. Your work is kept; check the official page before relying on it.'
                            : `The record now words this requirement differently: “${driftEntry.currentLabel}”. Your item is unchanged.`}
                        </p>
                      ) : null}

                      {item.response ? (
                        <div className="rounded-sm border border-line/70 bg-ink-950/40 p-3">
                          <p className="text-xs font-semibold tracking-wide text-muted-strong">
                            Your saved response
                          </p>
                          <p className="mt-1 text-sm whitespace-pre-wrap text-cream/90">
                            {item.response}
                          </p>
                        </div>
                      ) : null}

                      {canManage ? (
                        <div className="grid gap-4 md:grid-cols-2">
                          <ChecklistItemForm
                            csrfToken={csrfToken}
                            applicationId={application.id}
                            itemId={item.id}
                            isDone={item.isDone}
                            response={item.response}
                            isQuestion={isQuestionKind(item.kind)}
                          />
                          <DraftActions
                            csrfToken={csrfToken}
                            applicationId={application.id}
                            itemId={item.id}
                            draft={item.aiDraft}
                            response={item.response}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            {canManage ? (
              <div className="rounded-sm border border-line bg-ink-900/60 p-4">
                <AddTaskForm csrfToken={csrfToken} applicationId={application.id} />
              </div>
            ) : null}
          </section>

          <section aria-labelledby="documents-heading" className="space-y-4">
            <h2 id="documents-heading" className="font-display text-xl text-cream">
              Documents
            </h2>
            {documents.length === 0 ? (
              <p className="text-sm text-muted">
                No documents attached yet. Documents you upload here are private to this application
                and its owner.
              </p>
            ) : (
              <ul className="space-y-2">
                {documents.map((document) => (
                  <DocumentRow key={document.id} document={document} />
                ))}
              </ul>
            )}
            {canManage ? (
              <div className="rounded-sm border border-line bg-ink-900/60 p-4">
                <UploadDocumentForm csrfToken={csrfToken} applicationId={application.id} />
              </div>
            ) : null}
            <p className="text-xs text-muted">
              Looking for a document you already uploaded?{' '}
              <Link href="/workspace/documents" className="text-gold-300 hover:text-gold-200">
                Open the library
              </Link>{' '}
              to attach an existing file instead of uploading it twice.
            </p>
          </section>

          {application.organisationId ? (
            <section aria-labelledby="organisation-messages-heading" className="space-y-3">
              <h2 id="organisation-messages-heading" className="font-display text-xl text-cream">
                Messages from the organisation
              </h2>
              {organisationMessages.length === 0 ? (
                <p className="text-sm text-muted">
                  No information requests. Internal review notes are never shown here.
                </p>
              ) : (
                <ul className="space-y-3">
                  {organisationMessages.map((message) => (
                    <li
                      key={message.id}
                      className="rounded-sm border border-amber-700/40 bg-amber-500/5 p-4"
                    >
                      <p className="text-xs tracking-wide text-amber-200 uppercase">
                        Information requested
                      </p>
                      <p className="mt-1 text-sm text-cream">{message.body}</p>
                      <p className="mt-1 text-xs text-muted">
                        Asked by {message.authorName ?? 'your organisation'} on{' '}
                        {message.createdAt.toISOString().slice(0, 10)}
                        {message.resolvedAt ? ' · answered' : ''}
                      </p>
                      {message.replies.length > 0 ? (
                        <ul className="mt-3 space-y-1 border-t border-amber-700/30 pt-2 text-sm text-cream">
                          {message.replies.map((reply) => (
                            <li key={reply.id}>
                              <span className="text-xs text-muted">Your reply: </span>
                              {reply.body}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {!message.resolvedAt ? (
                        <InformationResponseForm
                          csrfToken={csrfToken}
                          slug={detail.organisationSlug ?? ''}
                          applicationId={application.id}
                          parentId={message.id}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {providerActivity &&
          (providerActivity.messages.length > 0 || providerActivity.decisions.length > 0) ? (
            <section aria-labelledby="provider-heading" className="space-y-3">
              <h2 id="provider-heading" className="font-display text-xl text-cream">
                Funding provider
              </h2>
              <p className="text-sm text-muted">
                Only messages and decisions the provider chose to share with you appear here.
              </p>
              {providerActivity.decisions.length > 0 ? (
                <ul className="space-y-2">
                  {providerActivity.decisions.map((decision) => (
                    <li key={decision.id} className="rounded-sm border border-line p-4">
                      <p className="text-xs tracking-wide text-gold-300 uppercase">
                        {PROVIDER_DECISION_LABELS[decision.decision]}
                      </p>
                      {decision.explanation ? (
                        <p className="mt-1 text-sm text-cream">{decision.explanation}</p>
                      ) : null}
                      <p className="mt-1 text-xs text-muted">
                        Shared{' '}
                        {decision.releasedAt
                          ? decision.releasedAt.toISOString().slice(0, 10)
                          : decision.createdAt.toISOString().slice(0, 10)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : null}
              {providerActivity.messages.length > 0 ? (
                <ul className="space-y-3">
                  {providerActivity.messages.map((message) => {
                    const answered = providerActivity.messages.some(
                      (candidate) =>
                        candidate.kind === 'response' && candidate.parentId === message.id,
                    );
                    return (
                      <li
                        key={message.id}
                        className="rounded-sm border border-line bg-ink-900/60 p-4"
                      >
                        <p className="text-xs tracking-wide text-gold-300 uppercase">
                          {message.kind === 'info_request'
                            ? 'Information requested'
                            : message.kind === 'response'
                              ? 'Your reply'
                              : 'Message from the provider'}
                        </p>
                        <p className="mt-1 text-sm text-cream">{message.body}</p>
                        <p className="mt-1 text-xs text-muted">
                          {message.createdAt.toISOString().slice(0, 10)}
                        </p>
                        {message.kind === 'info_request' && !answered && canManage ? (
                          <ApplicantProviderReplyForm
                            csrfToken={csrfToken}
                            applicationId={application.id}
                            parentId={message.id}
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>
          ) : null}

          <section aria-labelledby="notes-heading" className="space-y-3">
            <h2 id="notes-heading" className="font-display text-xl text-cream">
              Notes
            </h2>
            {canManage ? (
              <NotesForm
                csrfToken={csrfToken}
                applicationId={application.id}
                notes={application.notes}
              />
            ) : (
              <p className="text-sm whitespace-pre-wrap text-muted">
                {application.notes ?? 'No notes recorded.'}
              </p>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          {canManage ? (
            <section className="space-y-3 rounded-sm border border-line bg-ink-900/60 p-5">
              <h2 className="font-display text-lg text-cream">Status</h2>
              <StatusForm
                csrfToken={csrfToken}
                applicationId={application.id}
                currentStatus={status}
                nextStatuses={nextStatuses}
              />
              {application.submittedAt ? (
                <p className="text-xs text-muted">
                  Submission recorded by you on{' '}
                  {new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC' }).format(
                    application.submittedAt,
                  )}{' '}
                  UTC
                  {application.externalReference
                    ? ` · reference ${application.externalReference}`
                    : ''}
                  . CARAVAN did not submit this application and cannot confirm the provider received
                  it.
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="space-y-3 rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="font-display text-lg text-cream">Deadline</h2>
            <p className="text-sm text-cream">
              {opportunity.closesAt
                ? deadlineLabel(opportunity.closesAt, opportunity.deadlineTimezone)
                : 'No closing date stated in the record.'}
            </p>
            <p className="text-xs text-muted">{remainingLabel(opportunity.closesAt, now)}</p>
            <p className="text-xs text-muted">
              Taken from the opportunity record. CARAVAN never estimates a deadline.
            </p>
          </section>

          <section className="space-y-3 rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="font-display text-lg text-cream">Eligibility</h2>
            {!detail.hasProfile ? (
              <p className="text-sm text-muted">
                The profile this application was started from no longer exists, so CARAVAN cannot
                evaluate it.{' '}
                <Link href="/profile" className="text-gold-300 hover:text-gold-200">
                  Recreate your profile
                </Link>
                .
              </p>
            ) : !evaluation ? (
              <p className="text-sm text-muted">
                This record is not currently available for evaluation.
              </p>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-cream">
                  {evaluation.evaluation.outcome === 'meets'
                    ? 'Your profile meets every stated requirement CARAVAN can check.'
                    : evaluation.evaluation.outcome === 'unknown'
                      ? 'Some requirements cannot be checked from your profile yet.'
                      : evaluation.evaluation.outcome === 'needs_review'
                        ? 'Some requirements need a person to check them.'
                        : 'Your profile does not meet a stated requirement.'}
                </p>
                <ul className="space-y-2 text-xs">
                  {evaluation.evaluation.verdicts.map((verdict) => (
                    <li key={`${verdict.requirementId}-${verdict.label}`} className="space-y-0.5">
                      <span className="text-muted-strong">
                        {verdict.label}: {VERDICT_LABELS[verdict.status]}
                      </span>
                      <p className="text-muted">{verdict.reason}</p>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/matches/${opportunity.slug}`}
                  className="text-xs text-gold-300 hover:text-gold-200"
                >
                  Full explanation and saved match →
                </Link>
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="font-display text-lg text-cream">Documents on this application</h2>
            <p className="text-xs text-muted">
              {documents.length} document{documents.length === 1 ? '' : 's'} attached.
              {documents.length > 0
                ? ` Categories: ${[...new Set(documents.map((document) => documentCategoryLabel(document.category)))].join(', ')}.`
                : ''}
            </p>
          </section>

          {canManage ? (
            <section className="space-y-3 rounded-sm border border-red-900/40 bg-red-500/5 p-5">
              <h2 className="font-display text-lg text-cream">Delete this application</h2>
              <p className="text-xs text-muted">
                Archiving keeps the record and frees the slot for a new application. Deleting
                removes it and its documents permanently.
              </p>
              <DeleteApplicationForm csrfToken={csrfToken} applicationId={application.id} />
            </section>
          ) : (
            <p className="text-xs text-muted">
              You can read this application but not change it. Ask an organisation administrator if
              you need to edit it.
            </p>
          )}

          <ButtonLink href="/workspace" variant="secondary">
            Back to workspace
          </ButtonLink>
        </aside>
      </div>
    </div>
  );
}
