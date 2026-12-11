'use client';

import { useActionState } from 'react';
import {
  addEnquiryNoteAction,
  assignEnquiryAction,
  changeEnquiryStatusAction,
} from '@/app/actions/sales-actions';
import { HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

/** Moves an enquiry between the statuses the server allows from its current one. */
export function EnquiryStatusForm({
  csrfToken,
  enquiryId,
  options,
  current,
}: {
  csrfToken: string;
  enquiryId: string;
  options: readonly { value: string; label: string }[];
  current: string;
}) {
  const [state, action] = useActionState(changeEnquiryStatusAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="enquiryId" value={enquiryId} />
      <FormStatus state={state} />
      <SelectField
        label="Move to"
        name="status"
        options={options}
        hint={`Current status: ${current}. Only the moves listed here are accepted.`}
      />
      <SubmitButton pendingLabel="Saving…">Update status</SubmitButton>
    </form>
  );
}

/** Assigns the follow-up to a staff member, or clears it. */
export function EnquiryAssignForm({
  csrfToken,
  enquiryId,
  staff,
  assignedToUserId,
}: {
  csrfToken: string;
  enquiryId: string;
  staff: readonly { id: string; name: string }[];
  assignedToUserId: string | null;
}) {
  const [state, action] = useActionState(assignEnquiryAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="enquiryId" value={enquiryId} />
      <FormStatus state={state} />
      <SelectField
        label="Owner"
        name="assigneeUserId"
        defaultValue={assignedToUserId ?? ''}
        options={[
          { value: '', label: 'Unassigned' },
          ...staff.map((person) => ({ value: person.id, label: person.name })),
        ]}
        hint="Only staff who can open the inbox can be assigned."
      />
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        Save owner
      </SubmitButton>
    </form>
  );
}

/** Adds an internal note. Never visible to the person who sent the enquiry. */
export function EnquiryNoteForm({
  csrfToken,
  enquiryId,
}: {
  csrfToken: string;
  enquiryId: string;
}) {
  const [state, action] = useActionState(addEnquiryNoteAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="enquiryId" value={enquiryId} />
      <FormStatus state={state} />
      <TextareaField
        label="Internal note"
        name="body"
        rows={4}
        maxLength={4_000}
        hint="Visible to staff only. Up to 4,000 characters."
      />
      <SubmitButton pendingLabel="Adding…">Add note</SubmitButton>
    </form>
  );
}
