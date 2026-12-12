'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import {
  registerAction,
  requestPasswordResetAction,
  resendVerificationAction,
  resetPasswordAction,
  signInAction,
  verifyEmailAction,
} from '@/app/actions/auth-actions';
import { Field, HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function SignInForm({ csrfToken, next }: { csrfToken: string; next?: string }) {
  const [state, action] = useActionState(signInAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      {next ? <HiddenInput name="next" value={next} /> : null}
      <FormStatus state={state} />
      <Field
        label="Email"
        name="email"
        type="email"
        required
        autoComplete="email"
        errors={state.fieldErrors?.email}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        required
        autoComplete="current-password"
        errors={state.fieldErrors?.password}
      />
      <SubmitButton pendingLabel="Signing in…" className="w-full">
        Sign in
      </SubmitButton>
      <p className="text-sm text-muted">
        <Link href="/forgot-password" className="text-gold-300 underline-offset-4 hover:underline">
          Forgot your password?
        </Link>
      </p>
    </form>
  );
}

export function RegisterForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(registerAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Your name"
        name="displayName"
        required
        autoComplete="name"
        hint="Used on organisation records and applications."
        errors={state.fieldErrors?.displayName}
      />
      <Field
        label="Email"
        name="email"
        type="email"
        required
        autoComplete="email"
        errors={state.fieldErrors?.email}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        required
        autoComplete="new-password"
        minLength={12}
        hint="At least 12 characters. A memorable phrase is stronger than one word."
        errors={state.fieldErrors?.password}
      />
      <SubmitButton pendingLabel="Creating account…" className="w-full">
        Create account
      </SubmitButton>
      <p className="text-xs text-muted">
        New accounts start with member access. Organisation and platform roles are granted
        separately.
      </p>
    </form>
  );
}

export function ForgotPasswordForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(requestPasswordResetAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Email"
        name="email"
        type="email"
        required
        autoComplete="email"
        hint="We reply the same way whether or not the address is registered."
      />
      <SubmitButton pendingLabel="Sending…" className="w-full">
        Send reset link
      </SubmitButton>
    </form>
  );
}

export function ResetPasswordForm({ csrfToken, token }: { csrfToken: string; token: string }) {
  const [state, action] = useActionState(resetPasswordAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="token" value={token} />
      <FormStatus state={state} />
      <Field
        label="New password"
        name="password"
        type="password"
        required
        autoComplete="new-password"
        minLength={12}
        hint="At least 12 characters."
        errors={state.fieldErrors?.password}
      />
      <SubmitButton pendingLabel="Saving…" className="w-full">
        Set new password
      </SubmitButton>
      <p className="text-xs text-muted">
        Setting a new password signs out every existing session for this account.
      </p>
    </form>
  );
}

export function VerifyEmailForm({ csrfToken, token }: { csrfToken: string; token: string }) {
  const [state, action] = useActionState(verifyEmailAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="token" value={token} />
      <FormStatus state={state} />
      <SubmitButton pendingLabel="Confirming…" className="w-full">
        Confirm email address
      </SubmitButton>
    </form>
  );
}

export function ResendVerificationForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(resendVerificationAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <SubmitButton variant="secondary" pendingLabel="Working…">
        Send confirmation link again
      </SubmitButton>
    </form>
  );
}
