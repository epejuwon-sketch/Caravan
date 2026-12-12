'use client';

import { useActionState } from 'react';
import {
  alertAcknowledgeAction,
  alertAssignAction,
  alertEscalateAction,
  alertLinkCaseAction,
  alertNoteAction,
  alertReopenAction,
  alertResolveAction,
  alertSuppressAction,
  caseAssignAction,
  caseAttachFindingAction,
  caseDetachFindingAction,
  caseNoteAction,
  caseSeverityAction,
  caseTransitionAction,
  openSecurityCaseAction,
  processSecurityQueueAction,
  reviewFindingAction,
  findingOutcomeAction,
  ruleStateAction,
} from '@/app/actions/security-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { caseStatusLabel, levelLabel, reviewOutcomeLabel } from '@/modules/olaji/labels';
import type { RiskLevel, RiskReviewOutcome, SecurityCaseStatus } from '@/server/db/schema/enums';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

/**
 * Runs the intake and evaluation pass. The button does real work: it reads new
 * audit records, records what is missing and evaluates the queue.
 */
export function ProcessQueueForm({ csrfToken }: { csrfToken: string }) {
  const [state, action] = useActionState(processSecurityQueueAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <p className="text-xs leading-relaxed text-muted">
        Reads audit records from the last 24 hours, records any that are not yet security events,
        then evaluates the pending queue. Safe to repeat: nothing is recorded twice.
      </p>
      <SubmitButton pendingLabel="Processing…">Process security queue</SubmitButton>
    </form>
  );
}

export function FindingReviewForm({
  csrfToken,
  findingId,
  currentStatus,
}: {
  csrfToken: string;
  findingId: string;
  currentStatus: 'open' | 'in_review' | 'confirmed' | 'dismissed';
}) {
  const [state, action] = useActionState(reviewFindingAction, IDLE);
  const closed = currentStatus === 'confirmed' || currentStatus === 'dismissed';

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="findingId" value={findingId} />
      <FormStatus state={state} />

      {closed ? (
        <p className="rounded-sm border border-line bg-ink-800 px-4 py-3 text-sm text-muted-strong">
          This finding is closed. A closed finding is a record of a decision, so it is not
          overwritten; open a new finding if the behaviour recurs.
        </p>
      ) : (
        <>
          <TextareaField
            id="review-note"
            label="Review note"
            name="note"
            rows={3}
            maxLength={1000}
            hint="What you checked and what you concluded. At least 10 characters; stored with the decision."
            errors={state.fieldErrors?.note}
          />
          <div className="flex flex-wrap gap-2">
            <SubmitButton
              name="status"
              value="in_review"
              variant="secondary"
              pendingLabel="Saving…"
            >
              Mark in review
            </SubmitButton>
            <SubmitButton name="status" value="confirmed" pendingLabel="Saving…">
              Confirm finding
            </SubmitButton>
            <SubmitButton
              name="status"
              value="dismissed"
              variant="secondary"
              pendingLabel="Saving…"
            >
              Dismiss
            </SubmitButton>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Reviewing a finding changes nothing about the subject&apos;s access. It records that a
            person examined the evidence and what they concluded.
          </p>
        </>
      )}
    </form>
  );
}

export function OpenCaseForm({
  csrfToken,
  findingId,
  suggestedTitle,
}: {
  csrfToken: string;
  findingId: string;
  suggestedTitle: string;
}) {
  const [state, action] = useActionState(openSecurityCaseAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="findingId" value={findingId} />
      <FormStatus state={state} />
      <Field
        label="Case title"
        name="title"
        required
        minLength={3}
        maxLength={200}
        defaultValue={suggestedTitle}
        errors={state.fieldErrors?.title}
      />
      <TextareaField
        label="Summary"
        name="summary"
        rows={3}
        maxLength={4000}
        hint="What this enquiry covers. Visible to platform security staff only."
        errors={state.fieldErrors?.summary}
      />
      <SubmitButton variant="secondary" pendingLabel="Opening…">
        Open investigation case
      </SubmitButton>
    </form>
  );
}

/* --------------------------------------------------------- case workflow */

const LEVELS: readonly RiskLevel[] = ['informational', 'low', 'medium', 'high', 'critical'];

/**
 * Only the moves the state machine allows are offered. The service re-checks
 * the transition, so a hand-crafted form post cannot skip a step.
 */
export function CaseTransitionForm({
  csrfToken,
  caseId,
  allowed,
}: {
  csrfToken: string;
  caseId: string;
  allowed: readonly SecurityCaseStatus[];
}) {
  const [state, action] = useActionState(caseTransitionAction, IDLE);

  if (allowed.length === 0) {
    return <p className="text-sm text-muted">This case is closed and cannot move further.</p>;
  }

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SelectField
        label="Move to"
        name="to"
        options={allowed.map((status) => ({ value: status, label: caseStatusLabel(status) }))}
        hint="Resolving or closing needs a written reason; reopening does too."
      />
      <TextareaField
        id="transition-note"
        label="Status change reason"
        name="note"
        rows={3}
        maxLength={4000}
        hint="What changed and why. Stored on the case timeline and in the audit trail."
      />
      <SubmitButton pendingLabel="Recording…">Record status change</SubmitButton>
    </form>
  );
}

export function CaseAssignForm({
  csrfToken,
  caseId,
  staff,
  currentAssignee,
}: {
  csrfToken: string;
  caseId: string;
  staff: readonly { id: string; email: string }[];
  currentAssignee: string | null;
}) {
  const [state, action] = useActionState(caseAssignAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SelectField
        label="Assignee"
        name="assigneeUserId"
        defaultValue={currentAssignee ?? ''}
        options={[
          { value: '', label: 'Unassigned' },
          ...staff.map((person) => ({ value: person.id, label: person.email })),
        ]}
        hint="Only staff who can read security records are listed."
      />
      <TextareaField
        id="assignment-note"
        label="Assignment reason"
        name="note"
        rows={2}
        maxLength={4000}
        hint="Why this person, or why the case is going back to the queue."
      />
      <SubmitButton variant="secondary" pendingLabel="Assigning…">
        Update assignment
      </SubmitButton>
    </form>
  );
}

export function CaseSeverityForm({
  csrfToken,
  caseId,
  current,
}: {
  csrfToken: string;
  caseId: string;
  current: RiskLevel;
}) {
  const [state, action] = useActionState(caseSeverityAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SelectField
        label="Severity"
        name="severity"
        defaultValue={current}
        options={LEVELS.map((level) => ({ value: level, label: levelLabel(level) }))}
        hint="Severity describes potential impact, not certainty. Confidence lives on each finding."
      />
      <TextareaField
        id="severity-note"
        label="Severity reason"
        name="note"
        rows={2}
        maxLength={4000}
        hint="Why the severity changed."
      />
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        Update severity
      </SubmitButton>
    </form>
  );
}

export function CaseNoteForm({ csrfToken, caseId }: { csrfToken: string; caseId: string }) {
  const [state, action] = useActionState(caseNoteAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <TextareaField
        label="Investigation note"
        name="body"
        rows={4}
        maxLength={4000}
        hint="Visible to platform security staff only. Never shown to the subject of the case."
      />
      <SubmitButton variant="secondary" pendingLabel="Adding…">
        Add note
      </SubmitButton>
    </form>
  );
}

export function AttachFindingForm({
  csrfToken,
  caseId,
  findings,
}: {
  csrfToken: string;
  caseId: string;
  findings: readonly { id: string; signalType: string; level: RiskLevel }[];
}) {
  const [state, action] = useActionState(caseAttachFindingAction, IDLE);

  if (findings.length === 0) {
    return <p className="text-sm text-muted">No unattached findings are available to add.</p>;
  }

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <FormStatus state={state} />
      <SelectField
        label="Finding"
        name="findingId"
        options={findings.map((finding) => ({
          value: finding.id,
          label: `${levelLabel(finding.level)} · ${finding.signalType.replace(/_/g, ' ')}`,
        }))}
        hint="Attaching a more serious finding raises the case severity; it never lowers it."
      />
      <SubmitButton variant="secondary" pendingLabel="Attaching…">
        Attach finding
      </SubmitButton>
    </form>
  );
}

export function DetachFindingForm({
  csrfToken,
  caseId,
  findingId,
}: {
  csrfToken: string;
  caseId: string;
  findingId: string;
}) {
  const [state, action] = useActionState(caseDetachFindingAction, IDLE);

  return (
    <form action={action} className="space-y-2">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="caseId" value={caseId} />
      <HiddenInput name="findingId" value={findingId} />
      <FormStatus state={state} />
      <label htmlFor={`detach-note-${findingId}`} className="block text-xs text-muted">
        Why is this finding leaving the case?
      </label>
      <input
        id={`detach-note-${findingId}`}
        name="note"
        required
        minLength={10}
        maxLength={4000}
        className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream"
      />
      <SubmitButton variant="secondary" pendingLabel="Removing…">
        Remove from case
      </SubmitButton>
    </form>
  );
}

/* ------------------------------------------------------------------ alerts */

export function AlertAcknowledgeForm({
  csrfToken,
  alertId,
  staff,
  currentAssignee,
}: {
  csrfToken: string;
  alertId: string;
  staff: readonly { id: string; email: string }[];
  currentAssignee: string | null;
}) {
  const [state, action] = useActionState(alertAcknowledgeAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <SelectField
        label="Owner"
        name="assigneeUserId"
        defaultValue={currentAssignee ?? ''}
        options={[
          { value: '', label: 'Leave unassigned' },
          ...staff.map((person) => ({ value: person.id, label: person.email })),
        ]}
        hint="Acknowledging records that a person has seen this. It does not resolve it."
      />
      <TextareaField
        id="alert-ack-note"
        label="Acknowledgement note"
        name="note"
        rows={2}
        maxLength={2000}
        hint="Optional. What you are checking first."
      />
      <SubmitButton pendingLabel="Acknowledging…">Acknowledge alert</SubmitButton>
    </form>
  );
}

export function AlertAssignForm({
  csrfToken,
  alertId,
  staff,
  currentAssignee,
}: {
  csrfToken: string;
  alertId: string;
  staff: readonly { id: string; email: string }[];
  currentAssignee: string | null;
}) {
  const [state, action] = useActionState(alertAssignAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <SelectField
        label="Assignee"
        name="assigneeUserId"
        defaultValue={currentAssignee ?? ''}
        options={[
          { value: '', label: 'Unassigned' },
          ...staff.map((person) => ({ value: person.id, label: person.email })),
        ]}
        hint="Only staff who can read security records are listed."
      />
      <TextareaField
        id="alert-assign-note"
        label="Assignment reason"
        name="note"
        rows={2}
        maxLength={2000}
        hint="Why this person, or why the alert is going back to the queue."
      />
      <SubmitButton variant="secondary" pendingLabel="Assigning…">
        Update assignment
      </SubmitButton>
    </form>
  );
}

export function AlertNoteForm({ csrfToken, alertId }: { csrfToken: string; alertId: string }) {
  const [state, action] = useActionState(alertNoteAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <TextareaField
        id="alert-note"
        label="Operational note"
        name="note"
        rows={3}
        maxLength={2000}
        hint="What you checked and what you ruled out. Notes stay inside platform security."
      />
      <SubmitButton variant="secondary" pendingLabel="Adding…">
        Add note
      </SubmitButton>
    </form>
  );
}

export function AlertEscalateForm({ csrfToken, alertId }: { csrfToken: string; alertId: string }) {
  const [state, action] = useActionState(alertEscalateAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <TextareaField
        id="alert-escalate-note"
        label="Why escalate"
        name="note"
        rows={2}
        maxLength={2000}
        hint="Escalation raises priority by one level and records your reason."
      />
      <SubmitButton variant="secondary" pendingLabel="Escalating…">
        Escalate alert
      </SubmitButton>
    </form>
  );
}

export function AlertResolveForm({ csrfToken, alertId }: { csrfToken: string; alertId: string }) {
  const [state, action] = useActionState(alertResolveAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <TextareaField
        id="alert-resolution"
        label="Resolution"
        name="resolution"
        rows={3}
        maxLength={2000}
        hint="What was found and what was decided. Required before an alert can be resolved."
      />
      <SubmitButton pendingLabel="Resolving…">Resolve alert</SubmitButton>
    </form>
  );
}

export function AlertSuppressForm({ csrfToken, alertId }: { csrfToken: string; alertId: string }) {
  const [state, action] = useActionState(alertSuppressAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <TextareaField
        id="alert-suppress-reason"
        label="Why suppress"
        name="reason"
        rows={2}
        maxLength={1000}
        hint="Suppression is only possible before delivery. It is final and needs a written reason."
      />
      <SubmitButton variant="secondary" pendingLabel="Suppressing…">
        Suppress alert
      </SubmitButton>
    </form>
  );
}

export function AlertReopenForm({ csrfToken, alertId }: { csrfToken: string; alertId: string }) {
  const [state, action] = useActionState(alertReopenAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <TextareaField
        id="alert-reopen-note"
        label="Why reopen"
        name="note"
        rows={2}
        maxLength={2000}
        hint="The earlier resolution stays on the timeline; this records the new work."
      />
      <SubmitButton variant="secondary" pendingLabel="Reopening…">
        Reopen alert
      </SubmitButton>
    </form>
  );
}

export function AlertLinkCaseForm({
  csrfToken,
  alertId,
  cases,
}: {
  csrfToken: string;
  alertId: string;
  cases: readonly { id: string; reference: string; title: string }[];
}) {
  const [state, action] = useActionState(alertLinkCaseAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="alertId" value={alertId} />
      <FormStatus state={state} />
      <SelectField
        label="Case"
        name="caseId"
        options={[
          { value: '', label: 'Choose a case' },
          ...cases.map((entry) => ({
            value: entry.id,
            label: `${entry.reference} — ${entry.title}`,
          })),
        ]}
        hint="Links this alert to an existing enquiry so the two records agree."
      />
      <SubmitButton variant="secondary" pendingLabel="Linking…">
        Link to case
      </SubmitButton>
    </form>
  );
}

const OUTCOME_OPTIONS: readonly { value: RiskReviewOutcome; label: string }[] = [
  'confirmed_violation',
  'benign',
  'insufficient_evidence',
  'duplicate',
  'needs_investigation',
].map((value) => ({
  value: value as RiskReviewOutcome,
  label: reviewOutcomeLabel(value as RiskReviewOutcome),
}));

/**
 * Records a conclusion. The outcome sets the workflow state, so a reviewer
 * cannot leave the two disagreeing, and the reason is required.
 */
export function FindingOutcomeForm({
  csrfToken,
  findingId,
  currentOutcome,
  closed,
}: {
  csrfToken: string;
  findingId: string;
  currentOutcome: RiskReviewOutcome | null;
  closed: boolean;
}) {
  const [state, action] = useActionState(findingOutcomeAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="findingId" value={findingId} />
      <FormStatus state={state} />

      {closed ? (
        <p className="rounded-sm border border-line bg-ink-800 px-4 py-3 text-sm text-muted-strong">
          This finding is closed
          {currentOutcome ? ` as ${reviewOutcomeLabel(currentOutcome).toLowerCase()}` : ''}. A
          decision is a record, so it is not overwritten; reopen the finding if the behaviour
          recurs.
        </p>
      ) : (
        <>
          <SelectField
            label="Outcome"
            name="outcome"
            options={OUTCOME_OPTIONS}
            defaultValue={currentOutcome ?? 'needs_investigation'}
            hint="Confirmed and dismissed outcomes close the finding; needs investigation keeps it open."
          />
          <TextareaField
            id="outcome-note"
            label="Reason"
            name="note"
            rows={3}
            maxLength={1000}
            hint="What you checked and why you reached this conclusion. At least 10 characters; stored with the decision and reported per rule."
            errors={state.fieldErrors?.note}
          />
          <SubmitButton pendingLabel="Recording…">Record outcome</SubmitButton>
        </>
      )}
    </form>
  );
}

/**
 * Pauses or resumes a rule. The only runtime rule change the platform allows,
 * and it needs a written reason that is kept with the change.
 */
export function RuleStateForm({
  csrfToken,
  ruleKey,
  enabled,
  ruleName,
}: {
  csrfToken: string;
  ruleKey: string;
  enabled: boolean;
  ruleName: string;
}) {
  const [state, action] = useActionState(ruleStateAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="ruleKey" value={ruleKey} />
      <HiddenInput name="enabled" value={enabled ? 'false' : 'true'} />
      <FormStatus state={state} />
      <TextareaField
        id={`rule-reason-${ruleKey}`}
        label="Reason"
        name="reason"
        rows={2}
        maxLength={500}
        hint={`Why "${ruleName}" should be ${enabled ? 'paused' : 'resumed'}. At least 10 characters; kept with the change and in the audit trail.`}
        errors={state.fieldErrors?.reason}
      />
      <SubmitButton variant={enabled ? 'secondary' : 'primary'} pendingLabel="Saving…">
        {enabled ? 'Pause rule' : 'Resume rule'}
      </SubmitButton>
      <p className="text-xs leading-relaxed text-muted">
        Pausing stops new findings from this rule. Existing findings, alerts and cases are
        unchanged, and no threshold can be edited at runtime.
      </p>
    </form>
  );
}
