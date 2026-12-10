'use client';

import { useActionState } from 'react';
import {
  acceptInvitationAction,
  changeMemberRoleAction,
  createOrganisationAction,
  inviteMemberAction,
  transferOwnershipAction,
  updateOrganisationAction,
} from '@/app/actions/organisation-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import {
  ORGANISATION_TYPE_LABELS,
  SELECTABLE_ORGANISATION_TYPES,
} from '@/modules/organisations/labels';
import type { ActionResult } from '@/modules/identity/current-user';
import type { OrganisationMemberRole, OrganisationType } from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

export type CountryOption = { code: string; name: string };

const TYPE_OPTIONS = SELECTABLE_ORGANISATION_TYPES.map((type) => ({
  value: type,
  label: ORGANISATION_TYPE_LABELS[type],
}));

export function CreateOrganisationForm({
  csrfToken,
  countries,
}: {
  csrfToken: string;
  countries: CountryOption[];
}) {
  const [state, action] = useActionState(createOrganisationAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Organisation name"
        name="name"
        required
        maxLength={160}
        errors={state.fieldErrors?.name}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Organisation type"
          name="type"
          options={TYPE_OPTIONS}
          defaultValue="startup"
          errors={state.fieldErrors?.type}
        />
        <SelectField
          label="Country"
          name="countryCode"
          options={countries.map((country) => ({
            value: country.code,
            label: country.name,
          }))}
          defaultValue="NG"
          errors={state.fieldErrors?.countryCode}
        />
      </div>
      <TextareaField
        label="What the organisation does"
        name="description"
        hint="Optional. Shown to your team, not published on the catalogue."
        errors={state.fieldErrors?.description}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Website"
          name="websiteUrl"
          type="url"
          placeholder="https://"
          errors={state.fieldErrors?.websiteUrl}
        />
        <Field
          label="Registration number"
          name="registrationNumber"
          hint="Optional. Verification happens later."
          errors={state.fieldErrors?.registrationNumber}
        />
      </div>
      <SubmitButton pendingLabel="Creating…">Create organisation</SubmitButton>
      <p className="text-xs text-muted">
        You become the owner. Verification status is not affected by creating a record.
      </p>
    </form>
  );
}

export function UpdateOrganisationForm({
  csrfToken,
  countries,
  organisation,
}: {
  csrfToken: string;
  countries: CountryOption[];
  organisation: {
    id: string;
    slug: string;
    name: string;
    type: OrganisationType;
    countryCode: string;
    description: string | null;
    websiteUrl: string | null;
    registrationNumber: string | null;
  };
}) {
  const [state, action] = useActionState(updateOrganisationAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisation.id} />
      <HiddenInput name="slug" value={organisation.slug} />
      <FormStatus state={state} />
      <Field
        label="Organisation name"
        name="name"
        required
        maxLength={160}
        defaultValue={organisation.name}
        errors={state.fieldErrors?.name}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Organisation type"
          name="type"
          options={TYPE_OPTIONS}
          defaultValue={organisation.type}
          errors={state.fieldErrors?.type}
        />
        <SelectField
          label="Country"
          name="countryCode"
          options={countries.map((country) => ({
            value: country.code,
            label: country.name,
          }))}
          defaultValue={organisation.countryCode}
          errors={state.fieldErrors?.countryCode}
        />
      </div>
      <TextareaField
        label="What the organisation does"
        name="description"
        defaultValue={organisation.description ?? ''}
        errors={state.fieldErrors?.description}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Website"
          name="websiteUrl"
          type="url"
          defaultValue={organisation.websiteUrl ?? ''}
          errors={state.fieldErrors?.websiteUrl}
        />
        <Field
          label="Registration number"
          name="registrationNumber"
          defaultValue={organisation.registrationNumber ?? ''}
          errors={state.fieldErrors?.registrationNumber}
        />
      </div>
      <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
    </form>
  );
}

export function InviteMemberForm({
  csrfToken,
  organisationId,
  slug,
  canInviteAdmin,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  canInviteAdmin: boolean;
}) {
  const [state, action] = useActionState(inviteMemberAction, IDLE);

  const roleOptions = [
    { value: 'member', label: 'Member' },
    { value: 'reviewer', label: 'Reviewer' },
    ...(canInviteAdmin ? [{ value: 'admin', label: 'Admin' }] : []),
  ];

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisationId} />
      <HiddenInput name="slug" value={slug} />
      <FormStatus state={state} />
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <Field
          label="Email address"
          name="email"
          type="email"
          required
          errors={state.fieldErrors?.email}
        />
        <SelectField label="Role" name="role" options={roleOptions} defaultValue="member" />
      </div>
      <SubmitButton pendingLabel="Inviting…">Send invitation</SubmitButton>
      <p className="text-xs text-muted">
        Invitations expire after 7 days and only work for the invited address.
      </p>
    </form>
  );
}

export function MemberRoleForm({
  csrfToken,
  organisationId,
  slug,
  membershipId,
  currentRole,
  options,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  membershipId: string;
  currentRole: OrganisationMemberRole;
  options: { value: string; label: string }[];
}) {
  const [state, action] = useActionState(changeMemberRoleAction, IDLE);

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisationId} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="membershipId" value={membershipId} />
      <label className="sr-only" htmlFor={`role-${membershipId}`}>
        Role
      </label>
      <select
        id={`role-${membershipId}`}
        name="role"
        defaultValue={currentRole}
        className="rounded-sm border border-line bg-ink-900 px-2 py-1.5 text-xs text-cream focus:border-gold-500 focus:outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <SubmitButton variant="secondary" pendingLabel="Saving…" className="!px-3 !py-1.5 !text-xs">
        Update
      </SubmitButton>
      {state.status === 'error' ? (
        <span className="text-xs text-red-300">{state.message}</span>
      ) : null}
    </form>
  );
}

export function TransferOwnershipForm({
  csrfToken,
  organisationId,
  slug,
  members,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  members: { membershipId: string; label: string }[];
}) {
  const [state, action] = useActionState(transferOwnershipAction, IDLE);

  if (members.length === 0) {
    return (
      <p className="text-sm text-muted">Invite another member before transferring ownership.</p>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisationId} />
      <HiddenInput name="slug" value={slug} />
      <FormStatus state={state} />
      <SelectField
        label="New owner"
        name="membershipId"
        options={members.map((member) => ({
          value: member.membershipId,
          label: member.label,
        }))}
      />
      <SubmitButton variant="secondary" pendingLabel="Transferring…">
        Transfer ownership
      </SubmitButton>
      <p className="text-xs text-muted">You become an admin. Only the current owner can do this.</p>
    </form>
  );
}

export function AcceptInvitationForm({ csrfToken, token }: { csrfToken: string; token: string }) {
  const [state, action] = useActionState(acceptInvitationAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="token" value={token} />
      <FormStatus state={state} />
      <SubmitButton pendingLabel="Joining…">Accept invitation</SubmitButton>
    </form>
  );
}
