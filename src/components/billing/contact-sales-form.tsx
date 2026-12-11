'use client';

import { useActionState } from 'react';
import { submitSalesEnquiryAction } from '@/app/actions/billing-actions';
import { Field, HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import { CSRF_FIELD_NAME } from '@/modules/identity/constants';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

const SELECT_CLASSES =
  'w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream focus:border-gold-500 focus:outline-none';

const ORGANISATION_TYPES = [
  'Startup or SME',
  'Nonprofit or NGO',
  'Hospital or healthcare',
  'University or research',
  'Government or public institution',
  'Foundation or investor',
  'Other',
];

export function ContactSalesForm({
  csrfToken,
  defaultPlan = 'custom',
  defaultName,
  defaultEmail,
}: {
  csrfToken: string;
  defaultPlan?: string;
  defaultName?: string;
  defaultEmail?: string;
}) {
  const [state, formAction] = useActionState(submitSalesEnquiryAction, IDLE);

  return (
    <form action={formAction} className="space-y-4">
      <HiddenInput name={CSRF_FIELD_NAME} value={csrfToken} />
      <input type="hidden" name="planInterest" value={defaultPlan} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Your name"
          name="name"
          required
          autoComplete="name"
          defaultValue={defaultName}
          errors={state.fieldErrors?.name}
        />
        <Field
          label="Work email"
          name="email"
          type="email"
          required
          autoComplete="email"
          defaultValue={defaultEmail}
          errors={state.fieldErrors?.email}
        />
        <Field
          label="Organisation"
          name="organisationName"
          autoComplete="organization"
          errors={state.fieldErrors?.organisationName}
        />
        <Field
          label="Country code"
          name="countryCode"
          placeholder="NG"
          maxLength={2}
          hint="Two letters, for example NG."
          errors={state.fieldErrors?.countryCode}
        />
        <div className="space-y-1.5">
          <label
            htmlFor="organisationType"
            className="block text-xs font-semibold tracking-wide text-muted-strong"
          >
            Organisation type
          </label>
          <select
            id="organisationType"
            name="organisationType"
            className={SELECT_CLASSES}
            defaultValue=""
          >
            <option value="">Prefer not to say</option>
            {ORGANISATION_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
        <Field
          label="Seats needed"
          name="seats"
          type="number"
          hint="An estimate is fine."
          errors={state.fieldErrors?.seats}
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="message"
          className="block text-xs font-semibold tracking-wide text-muted-strong"
        >
          What do you need?
        </label>
        <textarea
          id="message"
          name="message"
          rows={4}
          maxLength={2000}
          className={SELECT_CLASSES}
          placeholder="Tell us about your team, the funding you are pursuing and anything you need configured."
        />
        {state.fieldErrors?.message?.length ? (
          <p className="text-xs text-red-300">{state.fieldErrors.message[0]}</p>
        ) : null}
      </div>

      <FormStatus state={state} />

      <div className="flex flex-wrap items-center gap-4">
        <SubmitButton pendingLabel="Sending…">Send enquiry</SubmitButton>
        <p className="text-xs text-muted">
          This records a request for a quote. It does not start a plan or a payment.
        </p>
      </div>
    </form>
  );
}
