'use client';

import { useActionState } from 'react';
import {
  cancelSubscriptionAction,
  reconcilePaymentAction,
  requestPlanChangeAction,
  resumeSubscriptionAction,
  startCheckoutAction,
} from '@/app/actions/billing-actions';
import { HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import { formatMinorUnits } from '@/lib/money';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export type PlanOption = {
  code: string;
  name: string;
  monthlyPriceMinor: number | null;
  yearlyPriceMinor: number | null;
  currencyCode: string | null;
  requiresOrganisation: boolean;
};

function priceLabel(plan: PlanOption): string {
  if (plan.monthlyPriceMinor === null || !plan.currencyCode) return 'Quoted by our team';
  if (plan.monthlyPriceMinor === 0) return 'Free';
  return `${formatMinorUnits(plan.monthlyPriceMinor, plan.currencyCode)} / month`;
}

const SELECT_CLASSES =
  'w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream focus:border-gold-500 focus:outline-none';

export function CheckoutForm({
  plans,
  csrfToken,
  organisationSlug,
  supersedesSubscriptionId,
  disabledReason,
}: {
  plans: PlanOption[];
  csrfToken: string;
  organisationSlug?: string;
  supersedesSubscriptionId?: string;
  disabledReason?: string | null;
}) {
  const [state, formAction] = useActionState(startCheckoutAction, IDLE);
  const purchasable = plans.filter((plan) => plan.monthlyPriceMinor !== null);
  const disabled = Boolean(disabledReason) || purchasable.length === 0;

  return (
    <form action={formAction} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      {organisationSlug ? <HiddenInput name="organisationSlug" value={organisationSlug} /> : null}
      {supersedesSubscriptionId ? (
        <HiddenInput name="supersedesSubscriptionId" value={supersedesSubscriptionId} />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="checkout-plan"
            className="block text-xs font-semibold tracking-wide text-muted-strong"
          >
            Plan
          </label>
          <select
            id="checkout-plan"
            name="planCode"
            required
            disabled={disabled}
            defaultValue={purchasable[0]?.code ?? ''}
            className={SELECT_CLASSES}
          >
            {purchasable.map((plan) => (
              <option key={plan.code} value={plan.code}>
                {plan.name} — {priceLabel(plan)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="checkout-interval"
            className="block text-xs font-semibold tracking-wide text-muted-strong"
          >
            Billing period
          </label>
          <select
            id="checkout-interval"
            name="interval"
            disabled={disabled}
            defaultValue="month"
            className={SELECT_CLASSES}
          >
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
          </select>
        </div>
      </div>

      {disabledReason ? (
        <p className="rounded-sm border border-line-strong bg-ink-900 px-4 py-3 text-xs text-muted">
          {disabledReason}
        </p>
      ) : (
        <p className="text-xs text-muted">
          Checkout creates an invoice and a payment attempt. Access is granted only after the
          provider confirms the payment.
        </p>
      )}

      <SubmitButton pendingLabel="Starting checkout…">Continue to payment</SubmitButton>
      <FormStatus state={state} />
    </form>
  );
}

export function SubscriptionActions({
  csrfToken,
  subscriptionId,
  organisationSlug,
  cancelAtPeriodEnd,
  status,
  canManage,
}: {
  csrfToken: string;
  subscriptionId: string;
  organisationSlug?: string;
  cancelAtPeriodEnd: boolean;
  status: string;
  canManage: boolean;
}) {
  const [cancelState, cancelAction] = useActionState(cancelSubscriptionAction, IDLE);
  const [resumeState, resumeAction] = useActionState(resumeSubscriptionAction, IDLE);

  if (!canManage) {
    return (
      <p className="text-xs text-muted">
        Only an organisation owner can change the organisation subscription.
      </p>
    );
  }

  if (cancelAtPeriodEnd) {
    return (
      <form action={resumeAction} className="space-y-3">
        <HiddenInput name="csrfToken" value={csrfToken} />
        <HiddenInput name="subscriptionId" value={subscriptionId} />
        {organisationSlug ? <HiddenInput name="organisationSlug" value={organisationSlug} /> : null}
        <p className="text-sm text-muted">
          This subscription will not renew. Access continues until the end of the paid period.
        </p>
        <SubmitButton variant="secondary" pendingLabel="Reverting…">
          Keep subscription
        </SubmitButton>
        <FormStatus state={resumeState} />
      </form>
    );
  }

  const immediate = status === 'pending';

  return (
    <form action={cancelAction} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="subscriptionId" value={subscriptionId} />
      {organisationSlug ? <HiddenInput name="organisationSlug" value={organisationSlug} /> : null}
      {immediate ? <HiddenInput name="immediately" value="true" /> : null}
      <p className="text-xs text-muted">
        {immediate
          ? 'This subscription has not been paid for. Cancelling it ends it now and charges nothing.'
          : 'Cancelling stops the next renewal. You keep access until the end of the period you paid for.'}
      </p>
      <SubmitButton variant="danger" pendingLabel="Saving…">
        {immediate ? 'Cancel unpaid subscription' : 'Cancel at period end'}
      </SubmitButton>
      <FormStatus state={cancelState} />
    </form>
  );
}

export function PlanChangeForm({
  csrfToken,
  subscriptionId,
  organisationSlug,
  plans,
}: {
  csrfToken: string;
  subscriptionId: string;
  organisationSlug?: string;
  plans: PlanOption[];
}) {
  const [state, formAction] = useActionState(requestPlanChangeAction, IDLE);
  if (plans.length === 0) return null;

  return (
    <form action={formAction} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="subscriptionId" value={subscriptionId} />
      {organisationSlug ? <HiddenInput name="organisationSlug" value={organisationSlug} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <select name="planCode" aria-label="Plan to move to" className={SELECT_CLASSES}>
          {plans.map((plan) => (
            <option key={plan.code} value={plan.code}>
              {plan.name} — {priceLabel(plan)}
            </option>
          ))}
        </select>
        <select name="interval" aria-label="Billing period" className={SELECT_CLASSES}>
          <option value="month">Monthly</option>
          <option value="year">Yearly</option>
        </select>
      </div>
      <p className="text-xs text-muted">
        Downgrades take effect at the next renewal. Upgrades start a new checkout so the new plan is
        paid for before it applies.
      </p>
      <SubmitButton variant="secondary" pendingLabel="Scheduling…">
        Schedule plan change
      </SubmitButton>
      <FormStatus state={state} />
    </form>
  );
}

export function CheckPaymentForm({
  csrfToken,
  reference,
}: {
  csrfToken: string;
  reference: string;
}) {
  const [state, formAction] = useActionState(reconcilePaymentAction, IDLE);

  return (
    <form action={formAction} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="reference" value={reference} />
      <SubmitButton pendingLabel="Checking with the provider…">Check payment status</SubmitButton>
      <FormStatus state={state} />
    </form>
  );
}
