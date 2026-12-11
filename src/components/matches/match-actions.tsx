'use client';

import { useActionState } from 'react';
import { explainMatchAction, saveMatchAction } from '@/app/actions/eligibility-actions';
import { HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function SaveMatchForm({
  csrfToken,
  slug,
  organisationId,
  alreadySaved,
}: {
  csrfToken: string;
  slug: string;
  organisationId: string | null;
  alreadySaved: boolean;
}) {
  const [state, action] = useActionState(saveMatchAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      {organisationId ? <HiddenInput name="organisationId" value={organisationId} /> : null}
      <FormStatus state={state} />
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        {alreadySaved ? 'Save the evaluation again' : 'Save this match'}
      </SubmitButton>
    </form>
  );
}

export function ExplainMatchForm({
  csrfToken,
  slug,
  organisationId,
}: {
  csrfToken: string;
  slug: string;
  organisationId: string | null;
}) {
  const [state, action] = useActionState(explainMatchAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      {organisationId ? <HiddenInput name="organisationId" value={organisationId} /> : null}
      <FormStatus state={state} />
      <SubmitButton pendingLabel="Asking AURIELA…">Ask AURIELA to explain</SubmitButton>
    </form>
  );
}
