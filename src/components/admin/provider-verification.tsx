'use client';

import { useActionState } from 'react';
import {
  approveProviderAction,
  reinstateProviderAction,
  rejectProviderAction,
  revokeProviderAction,
  suspendProviderAction,
} from '@/app/actions/provider-actions';
import { Field, HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

const ACTIONS = {
  approve: approveProviderAction,
  reject: rejectProviderAction,
  suspend: suspendProviderAction,
  reinstate: reinstateProviderAction,
  revoke: revokeProviderAction,
} as const;

const LABELS: Record<keyof typeof ACTIONS, string> = {
  approve: 'Approve',
  reject: 'Reject',
  suspend: 'Suspend',
  reinstate: 'Reinstate',
  revoke: 'Revoke',
};

export function ProviderVerificationDecisionForm({
  csrfToken,
  accountId,
  allowed,
}: {
  csrfToken: string;
  accountId: string;
  allowed: (keyof typeof ACTIONS)[];
}) {
  return (
    <div className="space-y-4">
      {allowed.map((key) => (
        <DecisionForm key={key} csrfToken={csrfToken} accountId={accountId} kind={key} />
      ))}
    </div>
  );
}

function DecisionForm({
  csrfToken,
  accountId,
  kind,
}: {
  csrfToken: string;
  accountId: string;
  kind: keyof typeof ACTIONS;
}) {
  const [state, action] = useActionState(ACTIONS[kind], IDLE);

  return (
    <form action={action} className="space-y-2 rounded-sm border border-line p-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="accountId" value={accountId} />
      <FormStatus state={state} />
      <Field
        label={`Note for ${LABELS[kind].toLowerCase()}`}
        name="note"
        maxLength={1000}
        hint="Stored on the verification record. The provider sees this note."
      />
      <SubmitButton>{LABELS[kind]}</SubmitButton>
    </form>
  );
}
