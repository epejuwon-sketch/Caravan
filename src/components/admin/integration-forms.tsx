'use client';

import { useActionState } from 'react';
import {
  clientLifecycleAction,
  createIntegrationAction,
  decideActionAction,
  issueTokenAction,
  killSwitchAction,
  revokeTokenAction,
} from '@/app/actions/integration-actions';
import {
  CheckboxField,
  Field,
  HiddenInput,
  SelectField,
  TextareaField,
} from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function IntegrationCreateForm({
  csrfToken,
  owners,
  organisations,
  scopes,
}: {
  csrfToken: string;
  owners: readonly { value: string; label: string }[];
  organisations: readonly { value: string; label: string }[];
  scopes: readonly { value: string; label: string }[];
}) {
  const [state, action] = useActionState(createIntegrationAction, IDLE);

  return (
    <form action={action} className="space-y-4 rounded-sm border border-line p-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Slug"
          name="slug"
          required
          minLength={3}
          maxLength={64}
          hint="Lowercase letters, digits and hyphens. Used in the audit trail."
          errors={state.fieldErrors?.slug}
        />
        <Field
          label="Name"
          name="name"
          required
          minLength={3}
          maxLength={120}
          errors={state.fieldErrors?.name}
        />
      </div>
      <TextareaField
        label="Description"
        name="description"
        rows={2}
        maxLength={1000}
        hint="What this principal is for. Visible to staff only."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Owner"
          name="ownerUserId"
          options={[{ value: '', label: 'Choose an owner' }, ...owners]}
          hint="Writes run with this user's live permissions, re-checked at execution."
          errors={state.fieldErrors?.ownerUserId}
        />
        <SelectField
          label="Organisation (optional)"
          name="organisationId"
          options={[{ value: '', label: 'No organisation binding' }, ...organisations]}
          hint="When set, organisation capabilities reach this organisation only."
          errors={state.fieldErrors?.organisationId}
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold tracking-wide text-muted-strong">Scopes</legend>
        {scopes.map((scope) => (
          <CheckboxField key={scope.value} label={scope.label} name="scopes" />
        ))}
        <p className="text-xs text-muted">
          Read scopes are the default. A write scope only creates drafts or proposals; nothing
          publishes, verifies or pays.
        </p>
      </fieldset>
      <SubmitButton>Create principal</SubmitButton>
    </form>
  );
}

export function TokenIssueForm({
  csrfToken,
  clientId,
  slug,
  disabled,
}: {
  csrfToken: string;
  clientId: string;
  slug: string;
  disabled: boolean;
}) {
  const [state, action] = useActionState(issueTokenAction, IDLE);

  return (
    <form action={action} className="space-y-3 rounded-sm border border-line p-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="clientId" value={clientId} />
      <HiddenInput name="slug" value={slug} />
      <FormStatus state={state} />
      {state.status === 'success' && state.draft ? (
        <div className="space-y-2 rounded-sm border border-gold-500/40 bg-gold-500/10 p-3">
          <p className="text-xs font-semibold text-gold-200">
            Token value — shown once, not recoverable
          </p>
          <code className="block rounded-sm bg-ink-900 p-2 text-xs break-all text-cream">
            {state.draft}
          </code>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Token name" name="name" maxLength={120} placeholder="A.E. production" />
        <Field
          label="Lifetime (days)"
          name="lifetimeDays"
          type="number"
          defaultValue="90"
          hint="1 to 365 days. Shorter is safer."
        />
      </div>
      <SubmitButton disabled={disabled}>
        {disabled ? 'Principal not active' : 'Issue token'}
      </SubmitButton>
    </form>
  );
}

export function TokenRevokeForm({
  csrfToken,
  tokenId,
  slug,
  prefix,
}: {
  csrfToken: string;
  tokenId: string;
  slug: string;
  prefix: string;
}) {
  const [state, action] = useActionState(revokeTokenAction, IDLE);

  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="tokenId" value={tokenId} />
      <HiddenInput name="slug" value={slug} />
      <div className="min-w-40 flex-1">
        <Field
          label={`Reason for revoking ${prefix}…`}
          name="reason"
          maxLength={500}
          placeholder="Rotated after exposure"
        />
      </div>
      <SubmitButton>Revoke</SubmitButton>
      {state.status !== 'idle' ? (
        <p
          className={
            state.status === 'success' ? 'text-xs text-emerald-300' : 'text-xs text-red-300'
          }
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

export function ClientLifecycleForm({
  csrfToken,
  clientId,
  slug,
  status,
}: {
  csrfToken: string;
  clientId: string;
  slug: string;
  status: 'active' | 'suspended' | 'revoked';
}) {
  const [state, action] = useActionState(clientLifecycleAction, IDLE);
  const intent = status === 'active' ? 'suspend' : status === 'suspended' ? 'resume' : null;

  return (
    <div className="space-y-4 rounded-sm border border-line p-4">
      <FormStatus state={state} />
      {intent ? (
        <form action={action} className="space-y-3">
          <HiddenInput name="csrfToken" value={csrfToken} />
          <HiddenInput name="clientId" value={clientId} />
          <HiddenInput name="slug" value={slug} />
          <HiddenInput name="intent" value={intent} />
          <Field
            label={intent === 'suspend' ? 'Reason for suspension' : 'Note'}
            name="reason"
            maxLength={500}
          />
          <SubmitButton>
            {intent === 'suspend' ? 'Suspend principal' : 'Resume principal'}
          </SubmitButton>
        </form>
      ) : (
        <p className="text-sm text-muted">
          This principal is revoked permanently. Create a new principal if access is needed again.
        </p>
      )}
      {status !== 'revoked' ? (
        <form action={action} className="space-y-3 border-t border-line pt-4">
          <HiddenInput name="csrfToken" value={csrfToken} />
          <HiddenInput name="clientId" value={clientId} />
          <HiddenInput name="slug" value={slug} />
          <HiddenInput name="intent" value="revoke" />
          <Field
            label="Reason for revocation"
            name="reason"
            maxLength={500}
            hint="Revocation kills every token immediately and cannot be undone."
          />
          <SubmitButton>Revoke permanently</SubmitButton>
        </form>
      ) : null}
    </div>
  );
}

export function KillSwitchForm({ csrfToken, engaged }: { csrfToken: string; engaged: boolean }) {
  const [state, action] = useActionState(killSwitchAction, IDLE);

  return (
    <form action={action} className="space-y-3 rounded-sm border border-line p-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="engaged" value={engaged ? 'false' : 'true'} />
      <FormStatus state={state} />
      <Field
        label={engaged ? 'Reason for releasing the switch' : 'Reason for engaging the switch'}
        name="reason"
        required
        minLength={5}
        maxLength={500}
      />
      <SubmitButton>{engaged ? 'Release kill switch' : 'Engage kill switch'}</SubmitButton>
    </form>
  );
}

export function ActionDecisionForm({
  csrfToken,
  actionId,
  disabled,
}: {
  csrfToken: string;
  actionId: string;
  disabled: boolean;
}) {
  const [state, action] = useActionState(decideActionAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <HiddenInput name="csrfToken" value={csrfToken} />
        <HiddenInput name="actionId" value={actionId} />
        <TextareaField
          label="Decision note"
          name="note"
          rows={2}
          maxLength={2000}
          hint="Recorded with the decision and shown in the audit trail."
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            name="decision"
            value="approve"
            disabled={disabled}
            className="rounded-sm bg-gold-500 px-4 py-2 text-sm font-semibold text-ink-950 disabled:opacity-50"
          >
            Approve and apply
          </button>
          <button
            type="submit"
            name="decision"
            value="reject"
            disabled={disabled}
            className="rounded-sm border border-line px-4 py-2 text-sm text-cream disabled:opacity-50"
          >
            Reject
          </button>
        </div>
      </form>
    </div>
  );
}
