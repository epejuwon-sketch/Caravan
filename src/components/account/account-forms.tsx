'use client';

import { useActionState } from 'react';
import {
  changePasswordAction,
  deactivateAccountAction,
  updateProfileAction,
} from '@/app/actions/auth-actions';
import { Field, HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function ProfileForm({
  csrfToken,
  displayName,
}: {
  csrfToken: string;
  displayName: string;
}) {
  const [state, action] = useActionState(updateProfileAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Display name"
        name="displayName"
        required
        defaultValue={displayName}
        autoComplete="name"
        errors={state.fieldErrors?.displayName}
      />
      <SubmitButton pendingLabel="Saving…">Save profile</SubmitButton>
    </form>
  );
}

export function ChangePasswordForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(changePasswordAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Current password"
        name="currentPassword"
        type="password"
        required
        autoComplete="current-password"
        errors={state.fieldErrors?.currentPassword}
      />
      <Field
        label="New password"
        name="newPassword"
        type="password"
        required
        autoComplete="new-password"
        minLength={12}
        hint="At least 12 characters. Every other session is signed out afterwards."
        errors={state.fieldErrors?.newPassword}
      />
      <SubmitButton pendingLabel="Updating…">Change password</SubmitButton>
    </form>
  );
}

export function DeactivateAccountForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(deactivateAccountAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Confirm your password"
        name="password"
        type="password"
        required
        autoComplete="current-password"
        errors={state.fieldErrors?.password}
      />
      <label className="flex items-start gap-3 text-sm text-muted-strong">
        <input type="checkbox" name="confirm" required className="mt-1" />
        <span>
          I understand that my account will be deactivated, my sessions ended and my email address
          kept on record so support can help me restore it.
        </span>
      </label>
      <SubmitButton variant="danger" pendingLabel="Deactivating…">
        Deactivate account
      </SubmitButton>
    </form>
  );
}
