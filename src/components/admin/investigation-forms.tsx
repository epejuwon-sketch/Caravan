'use client';

import { useActionState } from 'react';
import {
  acknowledgeCaseAction,
  acknowledgeEscalationAction,
  confirmRelationshipAction,
  createRelationshipAction,
  pauseSlaAction,
  resolveEscalationAction,
  resumeSlaAction,
  suggestRelationshipsAction,
  withdrawRelationshipAction,
} from '@/app/actions/investigation-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import { RELATIONSHIP_TYPES, RELATIONSHIP_TYPE_LABELS } from '@/modules/olaji/relationships';
import type { SecurityCaseRelationshipType } from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

export type RelatedCaseOption = { id: string; reference: string; title: string };

/**
 * Records a relationship. The type list is the closed set the service accepts,
 * and the service re-checks that the data supports the claim, so a link that
 * says "same subject" cannot be created for two unrelated accounts.
 */
export function RelationshipForm({
  csrfToken,
  caseId,
  candidates,
}: {
  csrfToken: string;
  caseId: string;
  candidates: RelatedCaseOption[];
}) {
  const [state, action] = useActionState(createRelationshipAction, IDLE);

  if (candidates.length === 0) {
    return (
      <p className="text-sm text-muted">
        There is no other case to relate this one to yet. Open a second case first.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />

      <SelectField
        id="related-case"
        label="Related case"
        name="relatedCaseId"
        defaultValue={candidates[0]!.id}
        options={candidates.map((option) => ({
          value: option.id,
          label: `${option.reference} — ${option.title}`,
        }))}
        errors={state.fieldErrors?.relatedCaseId}
      />

      <SelectField
        id="relationship-type"
        label="Relationship"
        name="type"
        defaultValue={'same_subject' satisfies SecurityCaseRelationshipType}
        options={RELATIONSHIP_TYPES.map((type) => ({
          value: type,
          label: RELATIONSHIP_TYPE_LABELS[type],
        }))}
        errors={state.fieldErrors?.type}
      />

      <TextareaField
        id="relationship-rationale"
        label="Why these cases are related"
        name="rationale"
        rows={3}
        maxLength={2000}
        hint="At least 10 characters. Stored on both timelines and in the audit trail."
        errors={state.fieldErrors?.rationale}
      />

      <SubmitButton pendingLabel="Recording…">Record relationship</SubmitButton>
    </form>
  );
}

/** Confirms one suggestion. The rationale is optional; the suggestion's own text is kept. */
export function ConfirmRelationshipForm({
  csrfToken,
  relationshipId,
  caseId,
}: {
  csrfToken: string;
  relationshipId: string;
  caseId: string;
}) {
  const [state, action] = useActionState(confirmRelationshipAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="relationshipId" value={relationshipId} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SubmitButton pendingLabel="Confirming…">Confirm relationship</SubmitButton>
    </form>
  );
}

/** Withdraws a link. A reason is required and stays in the history. */
export function WithdrawRelationshipForm({
  csrfToken,
  relationshipId,
  caseId,
}: {
  csrfToken: string;
  relationshipId: string;
  caseId: string;
}) {
  const [state, action] = useActionState(withdrawRelationshipAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="relationshipId" value={relationshipId} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <Field
        id={`withdraw-reason-${relationshipId}`}
        label="Why withdraw it"
        name="reason"
        maxLength={2000}
        hint="At least 10 characters."
        errors={state.fieldErrors?.reason}
      />
      <SubmitButton variant="secondary" pendingLabel="Withdrawing…">
        Withdraw
      </SubmitButton>
    </form>
  );
}

/** Runs correlation for one case. Suggestions land in the review queue. */
export function SuggestRelationshipsForm({
  csrfToken,
  caseId,
}: {
  csrfToken: string;
  caseId: string;
}) {
  const [state, action] = useActionState(suggestRelationshipsAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <p className="text-xs leading-relaxed text-muted">
        Compares this case against cases from the last 90 days that share an account, organisation
        or integration reference. It proposes; it never confirms, merges or reassigns anything.
      </p>
      <SubmitButton variant="secondary" pendingLabel="Looking…">
        Look for related cases
      </SubmitButton>
    </form>
  );
}

export function AcknowledgeCaseForm({
  csrfToken,
  caseId,
  alreadyAcknowledged,
}: {
  csrfToken: string;
  caseId: string;
  alreadyAcknowledged: boolean;
}) {
  const [state, action] = useActionState(acknowledgeCaseAction, IDLE);

  if (alreadyAcknowledged) {
    return (
      <p className="text-sm text-muted">
        Acknowledged. The time is recorded on the clock and cannot be moved.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <TextareaField
        id="acknowledge-note"
        label="Note (optional)"
        name="note"
        rows={2}
        maxLength={4000}
        hint="What you are doing next. Acknowledgement is a claim that somebody has the case."
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Recording…">Acknowledge case</SubmitButton>
    </form>
  );
}

export function PauseSlaForm({ csrfToken, caseId }: { csrfToken: string; caseId: string }) {
  const [state, action] = useActionState(pauseSlaAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <TextareaField
        id="pause-reason"
        label="Why pause the clock"
        name="reason"
        rows={2}
        maxLength={500}
        hint="At least 10 characters. Waiting on a provider, a court, a person — say which. A pause is audited and visible on the timeline."
        errors={state.fieldErrors?.reason}
      />
      <SubmitButton variant="secondary" pendingLabel="Pausing…">
        Pause clock
      </SubmitButton>
    </form>
  );
}

export function ResumeSlaForm({ csrfToken, caseId }: { csrfToken: string; caseId: string }) {
  const [state, action] = useActionState(resumeSlaAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SubmitButton pendingLabel="Resuming…">Resume clock</SubmitButton>
    </form>
  );
}

export function EscalationAcknowledgeForm({
  csrfToken,
  escalationId,
  caseId,
}: {
  csrfToken: string;
  escalationId: string;
  caseId: string;
}) {
  const [state, action] = useActionState(acknowledgeEscalationAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="escalationId" value={escalationId} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SubmitButton variant="secondary" pendingLabel="Recording…">
        Acknowledge
      </SubmitButton>
    </form>
  );
}

export function EscalationResolveForm({
  csrfToken,
  escalationId,
  caseId,
}: {
  csrfToken: string;
  escalationId: string;
  caseId: string;
}) {
  const [state, action] = useActionState(resolveEscalationAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="escalationId" value={escalationId} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <TextareaField
        id={`escalation-note-${escalationId}`}
        label="Resolution note"
        name="note"
        rows={2}
        maxLength={1000}
        hint="At least 10 characters: what resolved the overdue condition."
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Resolving…">Resolve escalation</SubmitButton>
    </form>
  );
}
