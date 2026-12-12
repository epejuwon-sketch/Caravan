'use client';

import { useActionState } from 'react';
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from '@/app/actions/notification-actions';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function MarkNotificationReadForm({
  csrfToken,
  notificationId,
}: {
  csrfToken: string;
  notificationId: string;
}) {
  const [state, action] = useActionState(markNotificationReadAction, IDLE);

  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="notificationId" value={notificationId} />
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        Mark read
      </SubmitButton>
      <FormStatus state={state} />
    </form>
  );
}

export function MarkAllNotificationsReadForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(markAllNotificationsReadAction, IDLE);

  return (
    <div className="space-y-2">
      <form action={action}>
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          Mark all as read
        </SubmitButton>
      </form>
      <FormStatus state={state} />
    </div>
  );
}
