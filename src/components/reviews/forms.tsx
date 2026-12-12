'use client';

import { useActionState } from 'react';
import {
  addInternalNoteAction,
  archiveCriterionAction,
  assignReviewerAction,
  completeReviewAction,
  createCriterionAction,
  draftReviewSummaryAction,
  removeReviewerAction,
  reopenReviewAction,
  requestInformationAction,
  respondToInformationRequestAction,
  saveAssessmentAction,
  updateCriterionAction,
} from '@/app/actions/review-actions';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import type { ReviewAssessmentVerdict } from '@/server/db/schema/enums';
import { REVIEW_RECOMMENDATIONS, REVIEW_RECOMMENDATION_LABELS } from '@/modules/reviews/state';

const IDLE: ActionResult = { status: 'idle' };

const VERDICT_OPTIONS: readonly { value: ReviewAssessmentVerdict; label: string }[] = [
  { value: 'meets', label: 'Meets' },
  { value: 'partially_meets', label: 'Partially meets' },
  { value: 'does_not_meet', label: 'Does not meet' },
  { value: 'unable_to_assess', label: 'Unable to assess' },
];

const RECOMMENDATION_OPTIONS = REVIEW_RECOMMENDATIONS.map((value) => ({
  value,
  label: REVIEW_RECOMMENDATION_LABELS[value],
}));

export function AssignReviewerForm({
  csrfToken,
  slug,
  applicationId,
  members,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  members: { userId: string; displayName: string; role: string }[];
}) {
  const [state, action] = useActionState(assignReviewerAction, IDLE);

  if (members.length === 0) {
    return (
      <p className="text-sm text-muted">
        Every member whose role can review is already assigned, or the organisation has no reviewer
        yet. Invite a member and give them the reviewer role.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <div className="flex-1">
          <SelectField
            label="Assign a reviewer"
            name="reviewerUserId"
            options={members.map((member) => ({
              value: member.userId,
              label: `${member.displayName} (${member.role})`,
            }))}
          />
        </div>
        <SubmitButton pendingLabel="Assigning…">Assign</SubmitButton>
      </form>
    </div>
  );
}

export function RemoveReviewerForm({
  csrfToken,
  slug,
  applicationId,
  reviewerUserId,
  reviewerName,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  reviewerUserId: string;
  reviewerName: string;
}) {
  const [state, action] = useActionState(removeReviewerAction, IDLE);

  return (
    <div className="space-y-2">
      <FormStatus state={state} />
      <form action={action} className="space-y-2">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <input type="hidden" name="reviewerUserId" value={reviewerUserId} />
        <label className="flex items-start gap-2 text-xs text-muted">
          <input
            type="checkbox"
            required
            className="mt-0.5 h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
          />
          <span>
            Remove {reviewerName} from this review. Their recorded assessments stay in the history.
          </span>
        </label>
        <SubmitButton variant="danger" pendingLabel="Removing…">
          Remove reviewer
        </SubmitButton>
      </form>
    </div>
  );
}

export function AssessmentForm({
  csrfToken,
  slug,
  applicationId,
  criterion,
  current,
  disabled,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  criterion: {
    id: string;
    title: string;
    description: string | null;
    weight: number;
    isRequired: boolean;
  };
  current: { verdict: ReviewAssessmentVerdict; note: string | null } | null;
  disabled: boolean;
}) {
  const [state, action] = useActionState(saveAssessmentAction, IDLE);

  return (
    <div className="space-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <div>
        <p className="text-sm text-cream">
          {criterion.title}
          <span className="ml-2 text-xs text-muted">
            weight {criterion.weight} · {criterion.isRequired ? 'required' : 'optional'}
          </span>
        </p>
        {criterion.description ? (
          <p className="mt-1 text-xs text-muted">{criterion.description}</p>
        ) : null}
      </div>
      {disabled ? (
        <p className="text-xs text-muted">
          {current
            ? `Your verdict: ${VERDICT_OPTIONS.find((option) => option.value === current.verdict)?.label ?? current.verdict}`
            : 'Not assessed.'}
        </p>
      ) : (
        <>
          <FormStatus state={state} />
          <form
            action={action}
            className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_1fr_auto] sm:items-end"
          >
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="applicationId" value={applicationId} />
            <input type="hidden" name="criterionId" value={criterion.id} />
            <SelectField
              id={`verdict-${criterion.id}`}
              label={`Your verdict on ${criterion.title}`}
              name="verdict"
              options={VERDICT_OPTIONS}
              defaultValue={current?.verdict ?? 'meets'}
            />
            <Field
              id={`verdict-note-${criterion.id}`}
              label="Evidence or note (optional)"
              name="note"
              defaultValue={current?.note ?? ''}
              maxLength={2000}
            />
            <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
          </form>
        </>
      )}
    </div>
  );
}

export function InternalNoteForm({
  csrfToken,
  slug,
  applicationId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(addInternalNoteAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <TextareaField
          id="review-internal-note"
          label="Internal note"
          name="body"
          rows={3}
          maxLength={4000}
          hint="Only organisation reviewers and managers can read this. The applicant never sees it."
        />
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          Add internal note
        </SubmitButton>
      </form>
    </div>
  );
}

export function InformationRequestForm({
  csrfToken,
  slug,
  applicationId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(requestInformationAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <TextareaField
          id="review-information-request"
          label="Ask the applicant for information"
          name="body"
          rows={3}
          maxLength={4000}
          hint="The applicant sees this request and who asked. Be specific about what is needed."
        />
        <SubmitButton variant="secondary" pendingLabel="Sending…">
          Send information request
        </SubmitButton>
      </form>
    </div>
  );
}

export function InformationResponseForm({
  csrfToken,
  slug,
  applicationId,
  parentId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  parentId: string;
}) {
  const [state, action] = useActionState(respondToInformationRequestAction, IDLE);

  return (
    <div className="mt-3 space-y-2">
      <FormStatus state={state} />
      <form action={action} className="space-y-2">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <input type="hidden" name="parentId" value={parentId} />
        <TextareaField
          id={`review-reply-${parentId}`}
          label="Your reply"
          name="body"
          rows={3}
          maxLength={4000}
        />
        <SubmitButton pendingLabel="Sending…">Reply</SubmitButton>
      </form>
    </div>
  );
}

export function CompleteReviewForm({
  csrfToken,
  slug,
  applicationId,
  disabled,
  disabledReason,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  disabled: boolean;
  disabledReason: string | null;
}) {
  const [state, action] = useActionState(completeReviewAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      {disabled ? (
        <p className="text-sm text-muted">{disabledReason}</p>
      ) : (
        <form action={action} className="space-y-3">
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="applicationId" value={applicationId} />
          <SelectField
            label="Internal recommendation"
            name="recommendation"
            options={RECOMMENDATION_OPTIONS}
            hint="This is the organisation’s own view. It does not change the application’s status and is not sent to the funding provider."
          />
          <TextareaField label="Review summary" name="summary" rows={4} maxLength={4000} />
          <SubmitButton pendingLabel="Completing…">Complete review</SubmitButton>
        </form>
      )}
    </div>
  );
}

export function ReopenReviewForm({
  csrfToken,
  slug,
  applicationId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(reopenReviewAction, IDLE);

  return (
    <div className="space-y-2">
      <FormStatus state={state} />
      <form action={action}>
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <SubmitButton variant="secondary" pendingLabel="Reopening…">
          Reopen review
        </SubmitButton>
      </form>
    </div>
  );
}

export function CriterionForm({
  csrfToken,
  slug,
  organisationId,
  criterion,
}: {
  csrfToken: string;
  slug: string;
  organisationId: string;
  criterion?: {
    id: string;
    title: string;
    description: string | null;
    isRequired: boolean;
    weight: number;
  };
}) {
  const [state, action] = useActionState(
    criterion ? updateCriterionAction : createCriterionAction,
    IDLE,
  );
  const suffix = criterion?.id ?? 'new';

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="organisationId" value={organisationId} />
        {criterion ? <input type="hidden" name="criterionId" value={criterion.id} /> : null}
        <Field
          id={`criterion-title-${suffix}`}
          label="Criterion title"
          name="title"
          defaultValue={criterion?.title}
          required
          maxLength={160}
        />
        <Field
          id={`criterion-weight-${suffix}`}
          label="Weight (1–5)"
          name="weight"
          type="number"
          defaultValue={String(criterion?.weight ?? 1)}
          required
          hint="Relative importance. It is not a probability and does not affect the funder’s rules."
        />
        <div className="sm:col-span-2">
          <TextareaField
            id={`criterion-description-${suffix}`}
            label="Description (optional)"
            name="description"
            defaultValue={criterion?.description ?? ''}
            rows={2}
            maxLength={600}
          />
        </div>
        <SelectField
          id={`criterion-required-${suffix}`}
          label="Requirement"
          name="isRequired"
          options={[
            { value: 'true', label: 'Required' },
            { value: 'false', label: 'Optional' },
          ]}
          defaultValue={criterion ? String(criterion.isRequired) : 'true'}
        />
        <div className="flex items-end">
          <SubmitButton pendingLabel="Saving…">
            {criterion ? 'Save criterion' : 'Add criterion'}
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}

export function ArchiveCriterionForm({
  csrfToken,
  slug,
  organisationId,
  criterionId,
}: {
  csrfToken: string;
  slug: string;
  organisationId: string;
  criterionId: string;
}) {
  const [state, action] = useActionState(archiveCriterionAction, IDLE);

  return (
    <div className="space-y-2">
      <FormStatus state={state} />
      <form action={action} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="organisationId" value={organisationId} />
        <input type="hidden" name="criterionId" value={criterionId} />
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            required
            className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
          />
          <span>Archive this criterion</span>
        </label>
        <SubmitButton variant="danger" pendingLabel="Archiving…">
          Archive
        </SubmitButton>
      </form>
    </div>
  );
}

export function DraftReviewSummaryForm({
  csrfToken,
  applicationId,
}: {
  csrfToken: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(draftReviewSummaryAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action}>
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <SubmitButton variant="secondary" pendingLabel="Drafting…">
          Draft a summary with AURIELA
        </SubmitButton>
      </form>
      <p className="text-xs text-muted">
        Generated text. AURIELA cannot change the review, record a verdict or invent evidence, and
        its draft is never saved automatically.
      </p>
    </div>
  );
}
