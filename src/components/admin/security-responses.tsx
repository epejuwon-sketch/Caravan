'use client';

import { useActionState } from 'react';
import {
  completeRecoveryTaskAction,
  createResponseProposalAction,
  decideResponseProposalAction,
  executeResponseProposalAction,
  restoreResponseAction,
  submitResponseProposalAction,
} from '@/app/actions/response-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

/**
 * Response forms.
 *
 * Each one carries only what the operator chose. The proposal, the decision and
 * the authorisation are decided on the server from the stored record, so a
 * hidden field can never turn into an approval.
 */

export type CandidateAction = {
  action: string;
  label: string;
  summary: string;
  requiredApprovals: number;
};

/** Drafts a proposal for one concrete target, from a finding's own candidates. */
export function CreateProposalForm({
  csrfToken,
  findingId,
  targetId,
  targetLabel,
  targetType,
  actions,
  caseId,
  alertId,
}: {
  csrfToken: string;
  findingId: string;
  targetId: string;
  targetLabel: string;
  targetType: string;
  actions: readonly CandidateAction[];
  caseId?: string | null;
  alertId?: string | null;
}) {
  const [state, action] = useActionState(createResponseProposalAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="findingId" value={findingId} />
      <HiddenInput name="targetId" value={targetId} />
      {caseId ? <HiddenInput name="caseId" value={caseId} /> : null}
      {alertId ? <HiddenInput name="alertId" value={alertId} /> : null}
      <FormStatus state={state} />
      <p className="text-xs text-muted">
        Target: <span className="text-cream">{targetLabel}</span> ({targetType})
      </p>
      <SelectField
        label="Response action"
        name="action"
        id={`action-${targetType}-${targetId}`}
        options={actions.map((entry) => ({
          value: entry.action,
          label: `${entry.label} · ${entry.requiredApprovals} approver${entry.requiredApprovals === 1 ? '' : 's'}`,
        }))}
        hint="Only actions with a real service behind them appear here."
      />
      <TextareaField
        label="Why this action"
        name="reason"
        id={`reason-${targetType}-${targetId}`}
        rows={2}
        maxLength={2000}
        hint="At least 20 characters. This is what an approver reads first."
      />
      <SubmitButton pendingLabel="Creating draft…">Create draft proposal</SubmitButton>
    </form>
  );
}

export function SubmitProposalForm({
  csrfToken,
  proposalId,
}: {
  csrfToken: string;
  proposalId: string;
}) {
  const [state, action] = useActionState(submitResponseProposalAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="proposalId" value={proposalId} />
      <FormStatus state={state} />
      <p className="text-xs text-muted">
        Submitting freezes the action and the target. The target is read again first, and the
        proposal carries a 24-hour approval window.
      </p>
      <SubmitButton pendingLabel="Submitting…">Submit for approval</SubmitButton>
    </form>
  );
}

export function DecideProposalForm({
  csrfToken,
  proposalId,
  disabledReason,
}: {
  csrfToken: string;
  proposalId: string;
  /** Set when this viewer may not decide, so the reason is on screen. */
  disabledReason?: string | null;
}) {
  const [state, action] = useActionState(decideResponseProposalAction, IDLE);
  const disabled = Boolean(disabledReason);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="proposalId" value={proposalId} />
      <FormStatus state={state} />
      {disabled ? (
        <p className="text-xs text-muted">{disabledReason}</p>
      ) : (
        <TextareaField
          label="Reason for this decision"
          name="reason"
          id={`decision-reason-${proposalId}`}
          rows={2}
          maxLength={2000}
          hint="At least 10 characters. Recorded with your account and shown to everyone who reads this proposal."
        />
      )}
      <div className="flex flex-wrap gap-2">
        <SubmitButton
          name="decision"
          value="approved"
          pendingLabel="Recording…"
          disabled={disabled}
        >
          Approve
        </SubmitButton>
        <SubmitButton
          name="decision"
          value="rejected"
          variant="danger"
          pendingLabel="Recording…"
          disabled={disabled}
        >
          Reject
        </SubmitButton>
      </div>
    </form>
  );
}

export function ExecuteProposalForm({
  csrfToken,
  proposalId,
  disabledReason,
  irreversible,
}: {
  csrfToken: string;
  proposalId: string;
  disabledReason?: string | null;
  irreversible: boolean;
}) {
  const [state, action] = useActionState(executeResponseProposalAction, IDLE);
  const disabled = Boolean(disabledReason);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="proposalId" value={proposalId} />
      <FormStatus state={state} />
      <p className="text-xs leading-relaxed text-muted">
        {irreversible
          ? 'This cannot be undone. The target is read again immediately before the action runs, and if anything about it has changed the action is refused.'
          : 'This is reversible inside its containment window. The target is read again immediately before the action runs.'}
      </p>
      {disabled ? <p className="text-xs text-muted">{disabledReason}</p> : null}
      <SubmitButton
        pendingLabel="Executing…"
        variant={irreversible ? 'danger' : 'primary'}
        disabled={disabled}
      >
        {irreversible ? 'Execute permanently' : 'Execute'}
      </SubmitButton>
    </form>
  );
}

export function RestoreProposalForm({
  csrfToken,
  proposalId,
  disabledReason,
}: {
  csrfToken: string;
  proposalId: string;
  disabledReason?: string | null;
}) {
  const [state, action] = useActionState(restoreResponseAction, IDLE);
  const disabled = Boolean(disabledReason);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="proposalId" value={proposalId} />
      <FormStatus state={state} />
      {disabled ? <p className="text-xs text-muted">{disabledReason}</p> : null}
      <SubmitButton pendingLabel="Restoring…" disabled={disabled}>
        Lift containment
      </SubmitButton>
    </form>
  );
}

export function RecoveryTaskForm({
  csrfToken,
  proposalId,
  taskId,
  disabledReason,
}: {
  csrfToken: string;
  proposalId: string;
  taskId: string;
  disabledReason?: string | null;
}) {
  const [state, action] = useActionState(completeRecoveryTaskAction, IDLE);
  const disabled = Boolean(disabledReason);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="proposalId" value={proposalId} />
      <HiddenInput name="taskId" value={taskId} />
      <FormStatus state={state} />
      {disabled ? (
        <p className="text-xs text-muted">{disabledReason}</p>
      ) : (
        <TextareaField
          label="What you decided"
          name="note"
          id={`task-note-${taskId}`}
          rows={2}
          maxLength={2000}
          hint="At least 10 characters. Recorded against the recovery task."
        />
      )}
      <SubmitButton pendingLabel="Closing…" disabled={disabled}>
        Close recovery task
      </SubmitButton>
    </form>
  );
}

/** Advanced entry point used when a finding offers no candidate target. */
export function DirectProposalForm({
  csrfToken,
  actions,
}: {
  csrfToken: string;
  actions: readonly CandidateAction[];
}) {
  const [state, action] = useActionState(createResponseProposalAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <Field
        label="Finding identifier"
        name="findingId"
        id="direct-finding"
        hint="The UUID of the finding that justifies this. A finding page lists its own targets."
        required
      />
      <Field
        label="Target identifier"
        name="targetId"
        id="direct-target"
        hint="The UUID of the session, account, token or principal. It is validated on the server."
        required
      />
      <SelectField
        label="Response action"
        name="action"
        id="direct-action"
        options={actions.map((entry) => ({ value: entry.action, label: entry.label }))}
      />
      <TextareaField
        label="Why this action"
        name="reason"
        id="direct-reason"
        rows={2}
        maxLength={2000}
        hint="At least 20 characters."
      />
      <Field
        label="Evidence references (optional)"
        name="evidence"
        id="direct-evidence"
        hint="Comma-separated, e.g. finding:…, alert:…"
      />
      <SubmitButton pendingLabel="Creating draft…" variant="secondary">
        Create draft
      </SubmitButton>
    </form>
  );
}
