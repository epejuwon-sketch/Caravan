'use client';

import { useActionState } from 'react';
import { toggleSavedOpportunityAction } from '@/app/actions/eligibility-actions';
import { FormStatus } from '@/components/ui/form-status';
import { HiddenInput } from '@/components/ui/field';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function SaveOpportunityButton({
  csrfToken,
  opportunityId,
  saved,
}: {
  csrfToken: string;
  opportunityId: string;
  saved: boolean;
}) {
  const [state, action] = useActionState(toggleSavedOpportunityAction, IDLE);

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="opportunityId" value={opportunityId} />
      <HiddenInput name="intent" value={saved ? 'unsave' : 'save'} />
      <SubmitButton variant={saved ? 'secondary' : 'primary'} pendingLabel="Saving…">
        {saved ? 'Remove from saved' : 'Save opportunity'}
      </SubmitButton>
      <FormStatus state={state} />
    </form>
  );
}
