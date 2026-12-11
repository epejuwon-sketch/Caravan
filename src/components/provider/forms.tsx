'use client';

import { useActionState } from 'react';
import {
  addProviderNoteAction,
  assignProviderReviewerAction,
  createPartnerGrantAction,
  draftProviderMessageAction,
  draftProviderSummaryAction,
  recordProviderDecisionAction,
  releaseProviderDecisionAction,
  respondToProviderRequestAction,
  removeProviderReviewerAction,
  requestProviderInformationAction,
  revokePartnerGrantAction,
  sendProviderMessageAction,
  submitProviderProgrammeAction,
  submitProviderVerificationAction,
  withdrawProviderProgrammeAction,
} from '@/app/actions/provider-actions';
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
import {
  PROVIDER_DECISION_DESCRIPTIONS,
  PROVIDER_DECISION_LABELS,
  PROVIDER_DECISIONS,
} from '@/modules/provider/applications';

const IDLE: ActionResult = { status: 'idle' };

const DECISION_OPTIONS = PROVIDER_DECISIONS.map((value) => ({
  value,
  label: PROVIDER_DECISION_LABELS[value],
}));

const PROVIDER_TYPE_OPTIONS = [
  { value: '', label: 'Choose the closest type' },
  { value: 'government', label: 'Government agency or ministry' },
  { value: 'foundation', label: 'Foundation or philanthropic fund' },
  { value: 'bank', label: 'Bank' },
  { value: 'development_finance_institution', label: 'Development finance institution' },
  { value: 'investor', label: 'Investor or fund' },
  { value: 'university', label: 'University or research institution' },
  { value: 'corporate', label: 'Corporate funder' },
  { value: 'multilateral', label: 'Multilateral organisation' },
  { value: 'ngo', label: 'Non-governmental organisation' },
  { value: 'intermediary', label: 'Intermediary or aggregator' },
  { value: 'other', label: 'Other' },
];

export function ProviderVerificationForm({
  csrfToken,
  organisationId,
  slug,
  defaultWebsite,
  defaultDescription,
  disabled,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  defaultWebsite: string | null;
  defaultDescription: string | null;
  disabled: boolean;
}) {
  const [state, action] = useActionState(submitProviderVerificationAction, IDLE);

  if (disabled) {
    return (
      <p className="text-sm text-muted">
        Only an organisation owner or administrator can submit a verification claim.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisationId} />
      <HiddenInput name="slug" value={slug} />
      <FormStatus state={state} />
      <SelectField
        label="Provider type"
        name="providerType"
        options={PROVIDER_TYPE_OPTIONS}
        defaultValue=""
        errors={state.fieldErrors?.providerType}
      />
      <Field
        label="Official website"
        name="websiteUrl"
        type="url"
        maxLength={300}
        defaultValue={defaultWebsite ?? ''}
        hint="The provider's own page where it publishes its programmes."
        errors={state.fieldErrors?.websiteUrl}
      />
      <TextareaField
        label="Short description"
        name="description"
        rows={3}
        maxLength={1000}
        defaultValue={defaultDescription ?? ''}
        errors={state.fieldErrors?.description}
      />
      <TextareaField
        label="Verification evidence"
        name="evidenceReference"
        rows={3}
        maxLength={2000}
        hint="Registration number, official contact page or other reference staff can check. Do not paste private documents."
        errors={state.fieldErrors?.evidenceReference}
      />
      <SubmitButton>Submit for verification</SubmitButton>
    </form>
  );
}

export function ProviderDecisionForm({
  csrfToken,
  slug,
  applicationId,
  canDecide,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  canDecide: boolean;
}) {
  const [state, action] = useActionState(recordProviderDecisionAction, IDLE);

  if (!canDecide) {
    return (
      <p className="text-sm text-muted">
        Recording a provider decision needs the organisation administrator role.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <FormStatus state={state} />
      <SelectField
        label="Decision"
        name="decision"
        options={DECISION_OPTIONS}
        defaultValue="under_review"
        hint={PROVIDER_DECISION_DESCRIPTIONS.under_review}
      />
      <TextareaField
        label="Explanation"
        name="explanation"
        rows={3}
        maxLength={4000}
        hint="Required for an award or a rejection. Shown to the applicant when you release the decision."
      />
      <CheckboxField
        label="Release to the applicant now"
        name="release"
        hint="Leave unticked to record the decision internally first."
      />
      <SubmitButton>Record decision</SubmitButton>
    </form>
  );
}

export function ReleaseDecisionForm({
  csrfToken,
  slug,
  applicationId,
  decisionId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  decisionId: string;
}) {
  const [state, action] = useActionState(releaseProviderDecisionAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <HiddenInput name="decisionId" value={decisionId} />
      <FormStatus state={state} />
      <SubmitButton>Release to applicant</SubmitButton>
    </form>
  );
}

export function ProviderMessageForm({
  csrfToken,
  slug,
  applicationId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(sendProviderMessageAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <FormStatus state={state} />
      <TextareaField
        label="Message to the applicant"
        id="provider-message"
        name="body"
        rows={3}
        maxLength={4000}
        hint="Sent inside CARAVAN. The applicant is notified; no email is sent."
      />
      <SubmitButton>Send message</SubmitButton>
    </form>
  );
}

export function ProviderInformationRequestForm({
  csrfToken,
  slug,
  applicationId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(requestProviderInformationAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <FormStatus state={state} />
      <TextareaField
        label="Information request"
        id="provider-info-request"
        name="body"
        rows={3}
        maxLength={4000}
        hint="Ask for exactly what is missing. The applicant answers in their workspace."
      />
      <SubmitButton>Send information request</SubmitButton>
    </form>
  );
}

export function ProviderNoteForm({
  csrfToken,
  slug,
  applicationId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
}) {
  const [state, action] = useActionState(addProviderNoteAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <FormStatus state={state} />
      <TextareaField
        label="Internal note"
        id="provider-internal-note"
        name="body"
        rows={3}
        maxLength={4000}
        hint="Only provider members who may review can read this. The applicant never sees it."
      />
      <SubmitButton>Save internal note</SubmitButton>
    </form>
  );
}

export function ProviderReviewerForm({
  csrfToken,
  slug,
  applicationId,
  candidates,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  candidates: { userId: string; displayName: string; role: string }[];
}) {
  const [state, action] = useActionState(assignProviderReviewerAction, IDLE);

  if (candidates.length === 0) {
    return (
      <p className="text-sm text-muted">
        Every member who may review is already assigned, or the organisation has no reviewer yet.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <FormStatus state={state} />
      <SelectField
        label="Assign a reviewer"
        name="reviewerUserId"
        options={candidates.map((candidate) => ({
          value: candidate.userId,
          label: `${candidate.displayName} (${candidate.role})`,
        }))}
      />
      <SubmitButton>Assign</SubmitButton>
    </form>
  );
}

export function RemoveProviderReviewerForm({
  csrfToken,
  slug,
  applicationId,
  reviewerUserId,
}: {
  csrfToken: string;
  slug: string;
  applicationId: string;
  reviewerUserId: string;
}) {
  const [state, action] = useActionState(removeProviderReviewerAction, IDLE);

  return (
    <form action={action}>
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="slug" value={slug} />
      <HiddenInput name="applicationId" value={applicationId} />
      <HiddenInput name="reviewerUserId" value={reviewerUserId} />
      <FormStatus state={state} />
      <SubmitButton>Remove</SubmitButton>
    </form>
  );
}

export function SubmitProgrammeForm({
  csrfToken,
  organisationSlug,
  opportunityId,
  disabled,
  disabledReason,
}: {
  csrfToken: string;
  organisationSlug: string;
  opportunityId: string;
  disabled: boolean;
  disabledReason?: string;
}) {
  const [state, action] = useActionState(submitProviderProgrammeAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationSlug" value={organisationSlug} />
      <HiddenInput name="opportunityId" value={opportunityId} />
      <FormStatus state={state} />
      {disabled ? (
        <p className="text-xs text-muted">{disabledReason}</p>
      ) : (
        <SubmitButton>Submit for platform review</SubmitButton>
      )}
    </form>
  );
}

export function WithdrawProgrammeForm({
  csrfToken,
  organisationSlug,
  opportunityId,
}: {
  csrfToken: string;
  organisationSlug: string;
  opportunityId: string;
}) {
  const [state, action] = useActionState(withdrawProviderProgrammeAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationSlug" value={organisationSlug} />
      <HiddenInput name="opportunityId" value={opportunityId} />
      <FormStatus state={state} />
      <Field label="Reason for withdrawal" name="reason" maxLength={500} required />
      <SubmitButton>Withdraw programme</SubmitButton>
    </form>
  );
}

export function PartnerGrantForm({
  csrfToken,
  organisationId,
  organisationSlug,
  scope,
  targetId,
  partnerOptions,
}: {
  csrfToken: string;
  organisationId: string;
  organisationSlug: string;
  scope: 'opportunity' | 'application';
  targetId: string;
  partnerOptions: { id: string; name: string }[];
}) {
  const [state, action] = useActionState(createPartnerGrantAction, IDLE);

  if (partnerOptions.length === 0) {
    return <p className="text-sm text-muted">There is no other organisation to share with yet.</p>;
  }

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisationId} />
      <HiddenInput name="organisationSlug" value={organisationSlug} />
      <HiddenInput name="scope" value={scope} />
      <HiddenInput name="targetId" value={targetId} />
      <FormStatus state={state} />
      <SelectField
        label="Share read-only with"
        name="granteeOrganisationId"
        options={partnerOptions.map((option) => ({ value: option.id, label: option.name }))}
        hint="The partner sees this record only. They cannot see other applicants or internal notes."
      />
      <Field label="Note" name="note" maxLength={2000} />
      <Field
        label="Expires (optional, YYYY-MM-DD)"
        name="expiresAt"
        maxLength={10}
        placeholder="2027-01-31"
      />
      <SubmitButton>Share read-only</SubmitButton>
    </form>
  );
}

export function RevokeGrantForm({
  csrfToken,
  organisationSlug,
  grantId,
}: {
  csrfToken: string;
  organisationSlug: string;
  grantId: string;
}) {
  const [state, action] = useActionState(revokePartnerGrantAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationSlug" value={organisationSlug} />
      <HiddenInput name="grantId" value={grantId} />
      <FormStatus state={state} />
      <SubmitButton>Revoke access</SubmitButton>
    </form>
  );
}

export function ProviderDraftForm({
  csrfToken,
  applicationId,
  kind,
}: {
  csrfToken: string;
  applicationId: string;
  kind: 'summary' | 'message';
}) {
  const [state, action] = useActionState(
    kind === 'summary' ? draftProviderSummaryAction : draftProviderMessageAction,
    IDLE,
  );

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="applicationId" value={applicationId} />
      <FormStatus state={state} />
      {kind === 'message' ? (
        <Field
          label="What should the message ask for?"
          name="intent"
          maxLength={500}
          hint="For example: ask for the latest audited accounts."
        />
      ) : null}
      <SubmitButton>
        {kind === 'summary' ? 'Draft an internal summary' : 'Draft a message'}
      </SubmitButton>
      {state.draft ? (
        <div className="space-y-2 rounded-sm border border-line p-3">
          <p className="text-xs tracking-wide text-gold-300 uppercase">Draft — check before use</p>
          <p className="text-sm whitespace-pre-wrap text-cream">{state.draft}</p>
        </div>
      ) : null}
    </form>
  );
}

/** Applicant-side reply to a provider information request. */
export function ApplicantProviderReplyForm({
  csrfToken,
  applicationId,
  parentId,
}: {
  csrfToken: string;
  applicationId: string;
  parentId: string;
}) {
  const [state, action] = useActionState(respondToProviderRequestAction, IDLE);

  return (
    <form action={action} className="mt-3 space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="applicationId" value={applicationId} />
      <HiddenInput name="parentId" value={parentId} />
      <FormStatus state={state} />
      <TextareaField
        label="Your reply"
        id="applicant-reply"
        name="body"
        rows={3}
        maxLength={4000}
      />
      <SubmitButton>Send reply</SubmitButton>
    </form>
  );
}
