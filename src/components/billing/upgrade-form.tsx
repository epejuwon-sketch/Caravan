'use client';

import { useActionState } from 'react';
import { startCheckoutAction } from '@/app/actions/billing-actions';
import { HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

/**
 * Confirms one plan change.
 *
 * Everything the checkout needs is carried in hidden inputs, and the server
 * re-derives the plan and its price from the catalogue. The disabled state is
 * presentation only: `startCheckout` refuses the same cases on its own.
 */
export function UpgradeConfirmForm({
  csrfToken,
  planCode,
  interval,
  organisationSlug,
  supersedesSubscriptionId,
  disabledReason,
}: {
  csrfToken: string;
  planCode: string;
  interval: 'month' | 'year';
  organisationSlug?: string;
  supersedesSubscriptionId?: string | null;
  disabledReason?: string | null;
}) {
  const [state, formAction] = useActionState(startCheckoutAction, IDLE);

  return (
    <form action={formAction} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="planCode" value={planCode} />
      <HiddenInput name="interval" value={interval} />
      {organisationSlug ? <HiddenInput name="organisationSlug" value={organisationSlug} /> : null}
      {supersedesSubscriptionId ? (
        <HiddenInput name="supersedesSubscriptionId" value={supersedesSubscriptionId} />
      ) : null}

      <FormStatus state={state} />

      <SubmitButton disabled={Boolean(disabledReason)} pendingLabel="Starting checkout…">
        Continue to payment
      </SubmitButton>
      {disabledReason ? <p className="text-xs text-muted">{disabledReason}</p> : null}
    </form>
  );
}
