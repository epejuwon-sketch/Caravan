'use client';

import { useActionState } from 'react';
import { deleteAurielaConversationAction } from '@/app/actions/auriela-actions';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function DeleteConversationForm({
  csrfToken,
  conversationId,
}: {
  csrfToken: string;
  conversationId: string;
}) {
  const [state, formAction] = useActionState(deleteAurielaConversationAction, IDLE);

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="conversationId" value={conversationId} />
      <FormStatus state={state} />
      <SubmitButton variant="danger" pendingLabel="Deleting…">
        Delete conversation
      </SubmitButton>
    </form>
  );
}
