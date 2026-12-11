'use client';

import { useActionState } from 'react';
import {
  acceptDraftAction,
  addMissingRequirementsAction,
  addTaskAction,
  archiveDocumentAction,
  createApplicationAction,
  deleteApplicationAction,
  deleteDocumentAction,
  discardDraftAction,
  draftResponseAction,
  linkDocumentAction,
  saveNotesAction,
  updateChecklistItemAction,
  updateDocumentAction,
  updateStatusAction,
  uploadDocumentAction,
} from '@/app/actions/workspace-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS } from '@/modules/workspace/labels';
import { ACCEPT_ATTRIBUTE } from '@/modules/workspace/upload-policy';
import {
  APPLICATION_STATUS_DESCRIPTIONS,
  APPLICATION_STATUS_LABELS,
  type ApplicationStatusValue,
} from '@/modules/workspace/status';

const IDLE: ActionResult = { status: 'idle' };

const CATEGORY_OPTIONS = DOCUMENT_CATEGORIES.map((value) => ({
  value,
  label: DOCUMENT_CATEGORY_LABELS[value],
}));

export function StartApplicationForm({
  csrfToken,
  opportunitySlug,
  scopes,
}: {
  csrfToken: string;
  opportunitySlug: string;
  scopes: { personal: boolean; organisations: { id: string; name: string }[] };
}) {
  const [state, action] = useActionState(createApplicationAction, IDLE);

  const options = [
    ...(scopes.personal ? [{ value: '', label: 'My personal profile' }] : []),
    ...scopes.organisations.map((organisation) => ({
      value: organisation.id,
      label: organisation.name,
    })),
  ];

  if (options.length === 0) {
    return (
      <p className="text-sm text-muted">
        Create an applicant profile first. An application is prepared against the profile it was
        started from.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="opportunitySlug" value={opportunitySlug} />
        {options.length > 1 ? (
          <div className="flex-1">
            <SelectField label="Preparing as" name="organisationId" options={options} />
          </div>
        ) : (
          <input type="hidden" name="organisationId" value={options[0]!.value} />
        )}
        <SubmitButton pendingLabel="Starting…">Start an application</SubmitButton>
      </form>
      <p className="text-xs text-muted">
        CARAVAN helps you prepare. It does not submit anything to the funding provider.
      </p>
    </div>
  );
}

export function StatusForm({
  csrfToken,
  applicationId,
  currentStatus,
  nextStatuses,
}: {
  csrfToken: string;
  applicationId: string;
  currentStatus: ApplicationStatusValue;
  nextStatuses: ApplicationStatusValue[];
}) {
  const [state, action] = useActionState(updateStatusAction, IDLE);
  const needsEvidence = nextStatuses.includes('submitted');

  const options = [currentStatus, ...nextStatuses].map((value) => ({
    value,
    label: APPLICATION_STATUS_LABELS[value],
  }));

  return (
    <div className="space-y-4">
      <FormStatus state={state} />
      <form action={action} className="space-y-4">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <SelectField
          label="Status"
          name="status"
          defaultValue={currentStatus}
          options={options}
          hint={APPLICATION_STATUS_DESCRIPTIONS[currentStatus]}
        />
        {needsEvidence ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Date you submitted"
              name="submittedOn"
              type="text"
              placeholder="2026-03-31"
              hint="Only needed when you record a submission."
            />
            <Field
              label="Provider reference"
              name="reference"
              placeholder="Application ID or acknowledgement number"
              hint="What the provider gave you. CARAVAN did not send the application."
            />
          </div>
        ) : null}
        <SubmitButton pendingLabel="Saving…">Update status</SubmitButton>
      </form>
    </div>
  );
}

export function NotesForm({
  csrfToken,
  applicationId,
  notes,
}: {
  csrfToken: string;
  applicationId: string;
  notes: string | null;
}) {
  const [state, action] = useActionState(saveNotesAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <TextareaField
          label="Preparation notes"
          name="notes"
          defaultValue={notes ?? ''}
          rows={5}
          maxLength={5000}
          hint="Private to you (or your organisation). AURIELA can summarise these notes when you ask."
        />
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          Save notes
        </SubmitButton>
      </form>
    </div>
  );
}

export function AddTaskForm({
  csrfToken,
  applicationId,
}: {
  csrfToken: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(addTaskAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <Field
          label="Your own task"
          name="title"
          maxLength={200}
          placeholder="Call the programme office"
        />
        <TextareaField label="Detail (optional)" name="detail" rows={2} maxLength={600} />
        <SubmitButton variant="secondary" pendingLabel="Adding…">
          Add task
        </SubmitButton>
      </form>
    </div>
  );
}

export function ChecklistItemForm({
  csrfToken,
  applicationId,
  itemId,
  isDone,
  response,
  isQuestion,
}: {
  csrfToken: string;
  applicationId: string;
  itemId: string;
  isDone: boolean;
  response: string | null;
  isQuestion: boolean;
}) {
  const [state, action] = useActionState(updateChecklistItemAction, IDLE);

  return (
    <div className="space-y-2">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <HiddenInput name="itemId" value={itemId} />
        <input type="hidden" name="isDone" value={isDone ? 'false' : 'true'} />
        {isQuestion || response ? (
          <TextareaField
            label="Your response"
            name="response"
            defaultValue={response ?? ''}
            rows={3}
            maxLength={5000}
            hint="Saved with this item. CARAVAN never sends it anywhere."
          />
        ) : (
          <input type="hidden" name="response" value={response ?? ''} />
        )}
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          {isDone ? 'Mark as not done' : 'Mark as done'}
        </SubmitButton>
      </form>
    </div>
  );
}

export function AddMissingRequirementsForm({
  csrfToken,
  applicationId,
  count,
}: {
  csrfToken: string;
  applicationId: string;
  count: number;
}) {
  const [state, action] = useActionState(addMissingRequirementsAction, IDLE);

  return (
    <div className="space-y-2">
      <FormStatus state={state} />
      <form action={action}>
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <SubmitButton variant="secondary" pendingLabel="Adding…">
          Add {count} new requirement{count === 1 ? '' : 's'} to my checklist
        </SubmitButton>
      </form>
    </div>
  );
}

export function UploadDocumentForm({
  csrfToken,
  applicationId,
  supersedesId,
  submitLabel = 'Upload document',
}: {
  csrfToken: string;
  applicationId?: string;
  supersedesId?: string;
  submitLabel?: string;
}) {
  const [state, action] = useActionState(uploadDocumentAction, IDLE);
  const inputId = supersedesId
    ? `file-${supersedesId}`
    : applicationId
      ? `file-${applicationId}`
      : 'file';

  return (
    <div className="space-y-3">
      <FormStatus state={state} />
      <form action={action} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        {applicationId ? <input type="hidden" name="applicationId" value={applicationId} /> : null}
        {supersedesId ? <input type="hidden" name="supersedesId" value={supersedesId} /> : null}
        <div className="space-y-1.5">
          <label
            htmlFor={inputId}
            className="block text-xs font-semibold tracking-wide text-muted-strong"
          >
            File
          </label>
          <input
            id={inputId}
            name="file"
            type="file"
            required
            accept={ACCEPT_ATTRIBUTE}
            className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream file:mr-3 file:rounded-sm file:border-0 file:bg-gold-500 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-ink-950"
          />
          <p className="text-xs text-muted">
            PDF, PNG, JPEG, Word, Excel, PowerPoint or plain text. Up to 25 MiB. Files are validated
            and stored, not malware-scanned: this environment has no scanner.
          </p>
        </div>
        <SelectField label="Category" name="category" options={CATEGORY_OPTIONS} />
        <TextareaField label="Description (optional)" name="description" rows={2} maxLength={600} />
        <SubmitButton pendingLabel="Uploading…">{submitLabel}</SubmitButton>
      </form>
    </div>
  );
}

export function DocumentActions({
  csrfToken,
  documentId,
  category,
  description,
  applications,
}: {
  csrfToken: string;
  documentId: string;
  category: string;
  description: string | null;
  applications: { value: string; label: string }[];
}) {
  const [editState, editAction] = useActionState(updateDocumentAction, IDLE);
  const [archiveState, archiveAction] = useActionState(archiveDocumentAction, IDLE);
  const [deleteState, deleteAction] = useActionState(deleteDocumentAction, IDLE);
  const [linkState, linkAction] = useActionState(linkDocumentAction, IDLE);

  return (
    <div className="space-y-4">
      <FormStatus state={editState} />
      <form action={editAction} className="space-y-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="documentId" value={documentId} />
        <SelectField
          label="Category"
          name="category"
          options={CATEGORY_OPTIONS}
          defaultValue={category}
        />
        <TextareaField
          label="Description"
          name="description"
          defaultValue={description ?? ''}
          rows={2}
          maxLength={600}
        />
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          Save details
        </SubmitButton>
      </form>

      {applications.length > 0 ? (
        <form action={linkAction} className="space-y-3 border-t border-line pt-4">
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <HiddenInput name="documentId" value={documentId} />
          <SelectField label="Attach to application" name="applicationId" options={applications} />
          <SubmitButton variant="secondary" pendingLabel="Attaching…">
            Attach
          </SubmitButton>
        </form>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <form action={archiveAction}>
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <HiddenInput name="documentId" value={documentId} />
          <SubmitButton variant="secondary" pendingLabel="Archiving…">
            Archive
          </SubmitButton>
        </form>
        <form action={deleteAction}>
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <HiddenInput name="documentId" value={documentId} />
          <SubmitButton variant="danger" pendingLabel="Deleting…">
            Delete permanently
          </SubmitButton>
        </form>
      </div>
      <FormStatus state={archiveState} />
      <FormStatus state={deleteState} />
      <FormStatus state={linkState} />
    </div>
  );
}

export function DraftActions({
  csrfToken,
  applicationId,
  itemId,
  draft,
  response,
}: {
  csrfToken: string;
  applicationId: string;
  itemId: string;
  draft: string | null;
  response: string | null;
}) {
  const [draftState, draftAction] = useActionState(draftResponseAction, IDLE);
  const [acceptState, acceptAction] = useActionState(acceptDraftAction, IDLE);
  const [discardState, discardAction] = useActionState(discardDraftAction, IDLE);

  return (
    <div className="space-y-3">
      <FormStatus state={draftState} />
      <form action={draftAction}>
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <HiddenInput name="itemId" value={itemId} />
        <SubmitButton variant="secondary" pendingLabel="Generating…">
          Ask AURIELA for a draft
        </SubmitButton>
      </form>

      {draft ? (
        <div className="space-y-3 rounded-sm border border-gold-600/40 bg-gold-500/5 p-3">
          <p className="text-xs font-semibold tracking-wide text-gold-300">
            AURIELA draft — generated, not verified
          </p>
          <p className="text-sm whitespace-pre-wrap text-cream/90">{draft}</p>
          <FormStatus state={acceptState} />
          <form action={acceptAction} className="space-y-2">
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <HiddenInput name="applicationId" value={applicationId} />
            <HiddenInput name="itemId" value={itemId} />
            <TextareaField
              label="Edit before saving"
              name="response"
              defaultValue={draft}
              rows={4}
              maxLength={5000}
              hint="Change anything that does not describe you accurately. You are the author of the saved answer."
            />
            <SubmitButton pendingLabel="Saving…">Save as my response</SubmitButton>
          </form>
          <form action={discardAction}>
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <HiddenInput name="applicationId" value={applicationId} />
            <HiddenInput name="itemId" value={itemId} />
            <SubmitButton variant="secondary" pendingLabel="Discarding…">
              Discard draft
            </SubmitButton>
          </form>
          <FormStatus state={discardState} />
        </div>
      ) : null}

      {response ? (
        <p className="text-xs text-muted">
          You have a saved response on this item. A new draft will not replace it until you accept
          the draft.
        </p>
      ) : null}
    </div>
  );
}

export function DeleteApplicationForm({
  csrfToken,
  applicationId,
}: {
  csrfToken: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(deleteApplicationAction, IDLE);

  return (
    <div className="space-y-2">
      <FormStatus state={state} />
      <form action={action} className="space-y-2">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <HiddenInput name="applicationId" value={applicationId} />
        <label htmlFor="confirm-delete" className="flex items-start gap-2 text-sm text-cream">
          <input
            id="confirm-delete"
            name="confirm"
            type="checkbox"
            required
            className="mt-0.5 h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
          />
          I understand the application, its checklist and its uploaded documents will be removed.
        </label>
        <SubmitButton variant="danger" pendingLabel="Deleting…">
          Delete application
        </SubmitButton>
      </form>
    </div>
  );
}
