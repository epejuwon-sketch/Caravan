'use client';

import { useActionState } from 'react';
import {
  opportunityLifecycleAction,
  verifyOpportunityAction,
} from '@/app/actions/opportunity-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import type { LifecycleAction } from '@/modules/opportunities/lifecycle';

const IDLE: ActionResult = { status: 'idle' };

const ACTION_LABELS: Record<LifecycleAction, string> = {
  submit: 'Submit for review',
  approve: 'Approve and publish',
  reject: 'Reject submission',
  withdraw: 'Withdraw',
  expire: 'Mark expired',
  archive: 'Archive',
};

export function LifecycleActions({
  csrfToken,
  opportunityId,
  actions,
}: {
  csrfToken: string;
  opportunityId: string;
  actions: LifecycleAction[];
}) {
  const [state, formAction] = useActionState(opportunityLifecycleAction, IDLE);

  if (actions.length === 0) {
    return <p className="text-sm text-muted">No lifecycle action is available in this state.</p>;
  }

  const needsNotes = actions.some((action) => action === 'approve' || action === 'reject');
  const canWithdraw = actions.includes('withdraw');

  return (
    <form action={formAction} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="opportunityId" value={opportunityId} />
      <FormStatus state={state} />

      {needsNotes || canWithdraw ? (
        <TextareaField
          label={canWithdraw ? 'Review or withdrawal note' : 'Review note'}
          name="notes"
          rows={3}
          maxLength={2_000}
          hint="A reason is required to reject or withdraw. Approval notes are optional."
        />
      ) : null}

      <div className="flex flex-wrap gap-3">
        {actions.includes('submit') ? (
          <SubmitButton variant="secondary" name="intent" value="submit">
            {ACTION_LABELS.submit}
          </SubmitButton>
        ) : null}
        {actions.includes('approve') ? (
          <SubmitButton name="intent" value="approve">
            {ACTION_LABELS.approve}
          </SubmitButton>
        ) : null}
        {actions.includes('reject') ? (
          <SubmitButton variant="danger" name="intent" value="reject">
            {ACTION_LABELS.reject}
          </SubmitButton>
        ) : null}
        {actions.includes('withdraw') ? (
          <SubmitButton variant="danger" name="intent" value="withdraw">
            {ACTION_LABELS.withdraw}
          </SubmitButton>
        ) : null}
        {actions.includes('archive') ? (
          <SubmitButton variant="secondary" name="intent" value="archive">
            {ACTION_LABELS.archive}
          </SubmitButton>
        ) : null}
      </div>
    </form>
  );
}

export function VerifySourceForm({
  csrfToken,
  opportunityId,
}: {
  csrfToken: string;
  opportunityId: string;
}) {
  const [state, formAction] = useActionState(verifyOpportunityAction, IDLE);

  return (
    <form action={formAction} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="opportunityId" value={opportunityId} />
      <FormStatus state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Method"
          name="method"
          options={[
            { value: 'manual_review', label: 'Manual review of the source page' },
            { value: 'document_check', label: 'Checked against provider documents' },
            { value: 'provider_confirmation', label: 'Confirmed by the provider' },
            { value: 'automated_check', label: 'Automated check of the source' },
          ]}
          defaultValue="manual_review"
        />
        <Field
          label="Evidence URL"
          name="evidenceUrl"
          type="url"
          hint="Optional link to the page or document you checked."
        />
      </div>
      <TextareaField
        label="Verification notes"
        name="notes"
        rows={3}
        maxLength={2_000}
        hint="What you confirmed and anything that could not be confirmed."
      />
      <SubmitButton variant="secondary" pendingLabel="Recording…">
        Record verification
      </SubmitButton>
    </form>
  );
}
