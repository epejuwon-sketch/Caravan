'use client';

import { useActionState } from 'react';
import {
  channelConfigureAction,
  channelTestAction,
  destinationCodeAction,
  destinationConfirmAction,
  onCallRemoveAction,
  onCallSetAction,
} from '@/app/actions/security-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export type ProviderOption = { value: string; label: string };

/**
 * Channel settings. Only the switch, the provider and the sender identity are
 * editable: credentials live in the environment, and thresholds and retry policy
 * ship with the release.
 */
export function ChannelConfigForm({
  csrfToken,
  channel,
  channelLabel,
  enabled,
  providers,
  provider,
  senderIdentity,
  disabled,
}: {
  csrfToken: string;
  channel: string;
  channelLabel: string;
  enabled: boolean;
  providers: readonly ProviderOption[];
  provider: string | null;
  senderIdentity: string | null;
  disabled: boolean;
}) {
  const [state, action] = useActionState(channelConfigureAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="channel" value={channel} />
      <FormStatus state={state} />

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="State"
          name="enabled"
          id={`enabled-${channel}`}
          defaultValue={enabled ? 'true' : 'false'}
          options={[
            { value: 'false', label: 'Off' },
            { value: 'true', label: 'On' },
          ]}
          hint="Switching on does not make a channel usable: a test delivery must be accepted first."
        />
        <SelectField
          label="Provider"
          name="provider"
          id={`provider-${channel}`}
          defaultValue={provider ?? providers[0]?.value ?? ''}
          options={providers.length > 0 ? providers : [{ value: '', label: 'None implemented' }]}
          hint="Changing the provider clears its verification."
        />
      </div>

      <Field
        label="Sender identity"
        name="senderIdentity"
        id={`sender-${channel}`}
        defaultValue={senderIdentity ?? ''}
        maxLength={200}
        hint={`Shown to recipients, e.g. a from-address for ${channelLabel}. Never a secret.`}
      />

      <TextareaField
        label="Reason for this change"
        name="reason"
        id={`reason-${channel}`}
        rows={2}
        maxLength={500}
        hint="Recorded in the audit trail with your account."
      />

      <SubmitButton pendingLabel="Saving…" disabled={disabled}>
        Save {channelLabel} settings
      </SubmitButton>
    </form>
  );
}

/**
 * Sends one test message to the operator's own confirmed destination. The
 * destination is chosen on the server from the caller's own row, so this form
 * cannot be pointed at somebody else.
 */
export function ChannelTestForm({
  csrfToken,
  channel,
  channelLabel,
  hasVerifiedDestination,
  disabled,
}: {
  csrfToken: string;
  channel: string;
  channelLabel: string;
  hasVerifiedDestination: boolean;
  disabled: boolean;
}) {
  const [state, action] = useActionState(channelTestAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="channel" value={channel} />
      <FormStatus state={state} />
      <p className="text-xs leading-relaxed text-muted">
        {hasVerifiedDestination
          ? `Sends one test message to your own confirmed ${channelLabel} destination. No alert recipient is contacted.`
          : `Add and confirm your own ${channelLabel} destination below before testing. A test is never sent to an unconfirmed address.`}
      </p>
      <SubmitButton pendingLabel="Sending…" disabled={disabled || !hasVerifiedDestination}>
        Send test message
      </SubmitButton>
    </form>
  );
}

export function DestinationForm({
  csrfToken,
  channel,
  label,
  placeholder,
  hint,
  masked,
  verified,
  disabled,
}: {
  csrfToken: string;
  channel: string;
  label: string;
  placeholder: string;
  hint: string;
  masked: string | null;
  verified: boolean;
  disabled: boolean;
}) {
  const [state, action] = useActionState(destinationCodeAction, IDLE);
  const [confirmState, confirmAction] = useActionState(destinationConfirmAction, IDLE);

  return (
    <div className="space-y-4 rounded-sm border border-line bg-ink-900/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-cream">{label}</h3>
        <p className="text-xs text-muted">
          {verified ? (
            <span className="text-gold-300">Confirmed</span>
          ) : masked ? (
            'Saved, not confirmed'
          ) : (
            'Not set'
          )}
          {masked ? <span className="ml-2 font-mono text-muted-strong">{masked}</span> : null}
        </p>
      </div>

      {!verified ? (
        <>
          <form action={action} className="space-y-3">
            <HiddenInput name="csrfToken" value={csrfToken} />
            <HiddenInput name="channel" value={channel} />
            <FormStatus state={state} />
            <Field
              label="Your destination"
              name="destination"
              id={`destination-${channel}`}
              placeholder={placeholder}
              hint={hint}
              disabled={disabled}
            />
            <SubmitButton pendingLabel="Sending code…" disabled={disabled}>
              Send confirmation code
            </SubmitButton>
          </form>

          {masked ? (
            <form action={confirmAction} className="space-y-3 border-t border-line pt-3">
              <HiddenInput name="csrfToken" value={csrfToken} />
              <HiddenInput name="channel" value={channel} />
              <FormStatus state={confirmState} />
              <Field
                label="Confirmation code"
                name="code"
                id={`code-${channel}`}
                type="text"
                maxLength={6}
                hint="Six digits, sent to the destination above. It expires after 15 minutes."
                disabled={disabled}
              />
              <SubmitButton pendingLabel="Checking…" disabled={disabled}>
                Confirm destination
              </SubmitButton>
            </form>
          ) : null}
        </>
      ) : (
        <p className="text-xs text-muted">
          This destination is confirmed and may be used for alerts and tests.
        </p>
      )}
    </div>
  );
}

export function OnCallEntryForm({
  csrfToken,
  reviewers,
  channels,
  disabled,
}: {
  csrfToken: string;
  reviewers: readonly { value: string; label: string }[];
  channels: readonly { value: string; label: string }[];
  disabled: boolean;
}) {
  const [state, action] = useActionState(onCallSetAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />

      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Reviewer"
          name="userId"
          id="oncall-user"
          options={reviewers}
          hint="Only active platform owners and administrators can read alerts."
        />
        <SelectField
          label="Channel"
          name="channel"
          id="oncall-channel"
          options={channels}
          hint="In-app always works. Other channels need a confirmed destination."
        />
        <Field
          label="Position"
          name="position"
          id="oncall-position"
          type="number"
          defaultValue="1"
          hint="1 is contacted first; 2 is the backup."
        />
      </div>

      <SubmitButton pendingLabel="Saving…" disabled={disabled}>
        Add or move on-call entry
      </SubmitButton>
    </form>
  );
}

export function OnCallRemoveForm({
  csrfToken,
  userId,
  channel,
  label,
  disabled,
}: {
  csrfToken: string;
  userId: string;
  channel: string;
  label: string;
  disabled: boolean;
}) {
  const [state, action] = useActionState(onCallRemoveAction, IDLE);

  return (
    <form action={action} className="flex items-center gap-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="userId" value={userId} />
      <HiddenInput name="channel" value={channel} />
      <FormStatus state={state} />
      <button
        type="submit"
        disabled={disabled}
        className="text-xs text-muted underline-offset-4 hover:text-red-300 hover:underline disabled:opacity-50"
        aria-label={`Remove ${label} from the on-call roster`}
      >
        Remove
      </button>
    </form>
  );
}
