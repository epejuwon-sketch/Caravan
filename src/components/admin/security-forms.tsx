'use client';

import { useActionState } from 'react';
import {
  openSecurityCaseAction,
  processSecurityQueueAction,
  reviewFindingAction,
} from '@/app/actions/security-actions';
import { Field, HiddenInput, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

/**
 * Runs the intake and evaluation pass. The button does real work: it reads new
 * audit records, records what is missing and evaluates the queue.
 */
export function ProcessQueueForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(processSecurityQueueAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <p className="text-xs leading-relaxed text-muted">
        Reads audit records from the last 24 hours, records any that are not yet security events,
        then evaluates the pending queue. Safe to repeat: nothing is recorded twice.
      </p>
      <SubmitButton pendingLabel="Processing…">Process security queue</SubmitButton>
    </form>
  );
}

export function FindingReviewForm({
  csrfToken,
  findingId,
  currentStatus,
}: {
  csrfToken: string;
  findingId: string;
  currentStatus: 'open' | 'in_review' | 'confirmed' | 'dismissed';
}) {
  const [state, action] = useActionState(reviewFindingAction, IDLE);
  const closed = currentStatus === 'confirmed' || currentStatus === 'dismissed';

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="findingId" value={findingId} />
      <FormStatus state={state} />

      {closed ? (
        <p className="rounded-sm border border-line bg-ink-800 px-4 py-3 text-sm text-muted-strong">
          This finding is closed. A closed finding is a record of a decision, so it is not
          overwritten; open a new finding if the behaviour recurs.
        </p>
      ) : (
        <>
          <TextareaField
            label="Review note"
            name="note"
            rows={3}
            maxLength={1000}
            hint="What you checked and what you concluded. At least 10 characters; stored with the decision."
            errors={state.fieldErrors?.note}
          />
          <div className="flex flex-wrap gap-2">
            <SubmitButton
              name="status"
              value="in_review"
              variant="secondary"
              pendingLabel="Saving…"
            >
              Mark in review
            </SubmitButton>
            <SubmitButton name="status" value="confirmed" pendingLabel="Saving…">
              Confirm finding
            </SubmitButton>
            <SubmitButton
              name="status"
              value="dismissed"
              variant="secondary"
              pendingLabel="Saving…"
            >
              Dismiss
            </SubmitButton>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Reviewing a finding changes nothing about the subject&apos;s access. It records that a
            person examined the evidence and what they concluded.
          </p>
        </>
      )}
    </form>
  );
}

export function OpenCaseForm({
  csrfToken,
  findingId,
  suggestedTitle,
}: {
  csrfToken: string;
  findingId: string;
  suggestedTitle: string;
}) {
  const [state, action] = useActionState(openSecurityCaseAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="findingId" value={findingId} />
      <FormStatus state={state} />
      <Field
        label="Case title"
        name="title"
        required
        minLength={3}
        maxLength={200}
        defaultValue={suggestedTitle}
        errors={state.fieldErrors?.title}
      />
      <TextareaField
        label="Summary"
        name="summary"
        rows={3}
        maxLength={4000}
        hint="What this enquiry covers. Visible to platform security staff only."
        errors={state.fieldErrors?.summary}
      />
      <SubmitButton variant="secondary" pendingLabel="Opening…">
        Open investigation case
      </SubmitButton>
    </form>
  );
}
