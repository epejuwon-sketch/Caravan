'use client';

import { useActionState } from 'react';
import { changePlatformRoleAction } from '@/app/actions/auth-actions';
import { HiddenInput } from '@/components/ui/field';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function PlatformRoleForm({
  csrfToken,
  userId,
  currentRole,
}: {
  csrfToken: string;
  userId: string;
  currentRole: string;
}) {
  const [state, action] = useActionState(changePlatformRoleAction, IDLE);

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="userId" value={userId} />
      <label className="sr-only" htmlFor={`platform-role-${userId}`}>
        Platform role
      </label>
      <select
        id={`platform-role-${userId}`}
        name="role"
        defaultValue={currentRole}
        className="rounded-sm border border-line bg-ink-900 px-2 py-1.5 text-xs text-cream focus:border-gold-500 focus:outline-none"
      >
        <option value="member">Member</option>
        <option value="reviewer">Reviewer</option>
        <option value="admin">Admin</option>
      </select>
      <SubmitButton variant="secondary" pendingLabel="Saving…" className="!px-3 !py-1.5 !text-xs">
        Update
      </SubmitButton>
      {state.status === 'error' ? (
        <span className="text-xs text-red-300">{state.message}</span>
      ) : null}
      {state.status === 'success' ? (
        <span className="text-xs text-emerald-300">{state.message}</span>
      ) : null}
    </form>
  );
}
