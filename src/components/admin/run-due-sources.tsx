'use client';

import { useActionState } from 'react';
import { runDueSourcesAction } from '@/app/actions/ingestion-actions';
import { HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

/**
 * Manual equivalent of the scheduled run. It processes at most three due
 * sources per press, so a request never becomes an unbounded batch job.
 */
export function RunDueSourcesForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(runDueSourcesAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="limit" value="3" />
      <FormStatus state={state} />
      <SubmitButton variant="secondary">Run due sources (max 3)</SubmitButton>
    </form>
  );
}
