'use server';

import { revalidatePath } from 'next/cache';
import { requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import { canApproveSecurity, canWriteSecurity } from '@/modules/olaji/access';
import {
  completeRecoveryTask,
  restoreContainedProposal,
} from '@/modules/olaji/response/containment';
import { executeResponseProposal } from '@/modules/olaji/response/execution';
import {
  createResponseProposal,
  decideResponseProposal,
  submitResponseProposal,
} from '@/modules/olaji/response/proposals';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

/**
 * Response server actions. Every one re-checks the caller's permission and the
 * double-submit token, and none of them accepts an authorisation decision from
 * the form: the service decides, the action only relays.
 */

function forbidden(): ActionResult {
  return {
    status: 'error',
    message: 'Security response is limited to platform security staff.',
  };
}

function revalidateProposal(id?: string): void {
  revalidatePath('/admin/security/responses');
  if (id) revalidatePath(`/admin/security/responses/${id}`);
}

export async function createResponseProposalAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const containmentRaw = field(formData, 'containmentMinutes');
  const containmentMinutes = containmentRaw ? Number.parseInt(containmentRaw, 10) : null;

  try {
    const outcome = await createResponseProposal(db, {
      actor: viewer.actor,
      action: field(formData, 'action'),
      targetId: field(formData, 'targetId'),
      findingId: field(formData, 'findingId'),
      reason: field(formData, 'reason'),
      evidenceRefs: field(formData, 'evidence')
        .split(/[\n,]/)
        .map((entry) => entry.trim())
        .filter(Boolean),
      caseId: field(formData, 'caseId') || null,
      alertId: field(formData, 'alertId') || null,
      containmentMinutes: Number.isFinite(containmentMinutes) ? containmentMinutes : null,
    });

    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateProposal(outcome.id);
    revalidatePath(`/admin/security/findings/${field(formData, 'findingId')}`);

    return {
      status: 'success',
      message: `Draft ${outcome.reference} created. Nothing has been approved or executed.`,
      notice:
        'Submit it for approval next. Until it is submitted the target is read again, and nothing is frozen.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function submitResponseProposalAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const proposalId = field(formData, 'proposalId');

  try {
    const outcome = await submitResponseProposal(db, { actor: viewer.actor, proposalId });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateProposal(proposalId);
    return {
      status: 'success',
      message: 'Submitted for approval.',
      notice: `The approval window closes ${outcome.expiresAt.toISOString()}. After that the proposal cannot be approved or executed.`,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function decideResponseProposalAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canApproveSecurity(viewer.actor)) {
    return {
      status: 'error',
      message: 'Approving a security response is limited to designated approvers.',
    };
  }

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const proposalId = field(formData, 'proposalId');
  const decision = field(formData, 'decision') === 'rejected' ? 'rejected' : 'approved';

  try {
    const outcome = await decideResponseProposal(db, {
      actor: viewer.actor,
      proposalId,
      decision,
      reason: field(formData, 'reason'),
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateProposal(proposalId);

    if (outcome.status === 'rejected') {
      return { status: 'success', message: 'Rejected. This proposal can no longer run.' };
    }
    if (outcome.status === 'approved') {
      return {
        status: 'success',
        message: 'Approved. The required independent approvals are in place.',
        notice:
          'Approval is not execution. The proposal still has to be executed, and the target is read again immediately before that happens.',
      };
    }
    return {
      status: 'success',
      message: `Decision recorded (${outcome.approvals} of the required approvals).`,
      notice: 'Another independent approver must still agree before this can run.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function executeResponseProposalAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const proposalId = field(formData, 'proposalId');

  try {
    const outcome = await executeResponseProposal(db, {
      proposalId,
      actor: viewer.actor,
      trigger: 'operator',
    });
    if (!outcome.ok) {
      revalidateProposal(proposalId);
      return { status: 'error', message: outcome.message };
    }

    revalidateProposal(proposalId);
    return {
      status: 'success',
      message: 'Executed and verified against the target.',
      notice: outcome.containmentUntil
        ? `Containment ends ${outcome.containmentUntil.toISOString()}, when a person must restore or extend it.`
        : 'This action has no containment window.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function restoreResponseAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const proposalId = field(formData, 'proposalId');

  try {
    const outcome = await restoreContainedProposal(db, { actor: viewer.actor, proposalId });
    revalidateProposal(proposalId);
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    return {
      status: 'success',
      message:
        outcome.outcome === 'restored'
          ? 'Containment lifted and the target is active again.'
          : 'The target was already active; nothing was changed by this action.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function completeRecoveryTaskAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const outcome = await completeRecoveryTask(db, {
      actor: viewer.actor,
      taskId: field(formData, 'taskId'),
      note: field(formData, 'note'),
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateProposal(field(formData, 'proposalId'));
    return { status: 'success', message: 'Recovery task closed.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}
