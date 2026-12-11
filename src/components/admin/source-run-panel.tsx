'use client';

import { useActionState } from 'react';
import {
  runSourceAction,
  toggleSourceActiveAction,
  verifySourceAction,
} from '@/app/actions/source-actions';
import {
  CheckboxField,
  Field,
  HiddenInput,
  SelectField,
  TextareaField,
} from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

const METHODS = [
  { value: 'manual_review', label: 'Manual review of the page' },
  { value: 'document_check', label: 'Document check' },
  { value: 'provider_confirmation', label: 'Confirmation from the provider' },
  { value: 'automated_check', label: 'Automated check' },
];

export function SourceRunPanel({
  csrfToken,
  sourceId,
  isActive,
  canRun,
}: {
  csrfToken: string;
  sourceId: string;
  isActive: boolean;
  canRun: boolean;
}) {
  const [runState, runAction] = useActionState(runSourceAction, IDLE);
  const [toggleState, toggleAction] = useActionState(toggleSourceActiveAction, IDLE);

  return (
    <div className="space-y-4">
      <FormStatus state={runState} />
      {canRun ? (
        <form action={runAction} className="space-y-3">
          <HiddenInput name="csrfToken" value={csrfToken} />
          <HiddenInput name="sourceId" value={sourceId} />
          <CheckboxField
            label="Run even if the minimum interval has not passed"
            name="ignoreInterval"
            hint="Useful after fixing a source. The override is recorded in the audit trail."
          />
          <SubmitButton>Run this source now</SubmitButton>
          <p className="text-xs text-muted">
            One bounded retrieval: a 10 second timeout, a 2 MB limit and at most three redirects.
            Nothing is published by a run.
          </p>
        </form>
      ) : (
        <p className="text-sm text-muted">
          This source is set to manual entry, so there is nothing to retrieve automatically.
        </p>
      )}

      <form action={toggleAction} className="space-y-3 border-t border-line pt-4">
        <HiddenInput name="csrfToken" value={csrfToken} />
        <HiddenInput name="sourceId" value={sourceId} />
        <HiddenInput name="isActive" value={isActive ? 'false' : 'true'} />
        <FormStatus state={toggleState} />
        <SubmitButton variant="secondary">
          {isActive ? 'Deactivate source' : 'Activate source'}
        </SubmitButton>
      </form>
    </div>
  );
}

export function SourceVerificationForm({
  csrfToken,
  sourceId,
  verified,
}: {
  csrfToken: string;
  sourceId: string;
  verified: boolean;
}) {
  const [state, action] = useActionState(verifySourceAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="sourceId" value={sourceId} />
      <FormStatus state={state} />

      <SelectField label="How was it checked?" name="method" options={METHODS} />
      <Field
        label="Evidence URL"
        name="evidenceUrl"
        type="url"
        hint="The page or document that proves this is the provider's own channel."
      />
      <TextareaField
        label="Notes"
        name="notes"
        rows={2}
        maxLength={1_000}
        hint="What you checked and when. Keep it factual."
      />
      <CheckboxField
        label="Designate as an official provider channel"
        name="designateOfficial"
        defaultChecked={false}
        hint={
          verified
            ? 'Already verified. Re-verifying keeps the official designation only if ticked.'
            : 'Only tick this when you have confirmed the URL belongs to the provider itself.'
        }
      />

      <SubmitButton>{verified ? 'Record re-verification' : 'Record verification'}</SubmitButton>
    </form>
  );
}
