'use server';

import { revalidatePath } from 'next/cache';
import { requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { canWriteSecurity } from '@/modules/olaji/access';
import { acknowledgeCase } from '@/modules/olaji/case-workflow';
import { suggestRelationshipsForCase } from '@/modules/olaji/correlation';
import {
  confirmRelationship,
  createCaseRelationship,
  withdrawRelationship,
} from '@/modules/olaji/relationships';
import { pauseSlaClock, resumeSlaClock } from '@/modules/olaji/sla/clock';
import { acknowledgeEscalation, resolveEscalation } from '@/modules/olaji/sla/escalation';
import type { SecurityCaseRelationshipType } from '@/server/db/schema/enums';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

/**
 * Investigation server actions.
 *
 * Every action re-checks the caller's permission and the double-submit token,
 * and none of them accepts a decision from the form: the service decides, the
 * action relays the answer. A suggestion is never confirmed by the act of
 * loading a page, and a pause is never applied without a reason.
 */

function forbidden(): ActionResult {
  return {
    status: 'error',
    message: 'Investigation governance is limited to platform security staff.',
  };
}

function revalidateCase(caseId?: string): void {
  revalidatePath('/admin/security/investigations');
  revalidatePath('/admin/security/cases');
  if (caseId) revalidatePath(`/admin/security/cases/${caseId}`);
}

export async function createRelationshipAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');
  const relatedCaseId = field(formData, 'relatedCaseId');
  const type = field(formData, 'type') as SecurityCaseRelationshipType;

  try {
    const outcome = await createCaseRelationship(db, {
      actor: viewer.actor,
      sourceCaseId: caseId,
      relatedCaseId,
      type,
      rationale: field(formData, 'rationale'),
    });

    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(caseId);
    revalidatePath(`/admin/security/cases/${relatedCaseId}`);
    return {
      status: 'success',
      message: 'Relationship recorded.',
      notice: 'Both cases now show the link, its reason and who recorded it.',
    };
  } catch {
    return { status: 'error', message: 'Could not record that relationship.' };
  }
}

export async function confirmRelationshipAction(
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
    const outcome = await confirmRelationship(db, {
      actor: viewer.actor,
      relationshipId: field(formData, 'relationshipId'),
      rationale: field(formData, 'rationale') || undefined,
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(field(formData, 'caseId'));
    return {
      status: 'success',
      message: 'Relationship confirmed.',
      notice: 'It now appears as a confirmed link on both cases.',
    };
  } catch {
    return { status: 'error', message: 'Could not confirm that relationship.' };
  }
}

export async function withdrawRelationshipAction(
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
    const outcome = await withdrawRelationship(db, {
      actor: viewer.actor,
      relationshipId: field(formData, 'relationshipId'),
      reason: field(formData, 'reason'),
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(field(formData, 'caseId'));
    return {
      status: 'success',
      message: 'Relationship withdrawn.',
      notice: 'The row stays in the history with your reason against it.',
    };
  } catch {
    return { status: 'error', message: 'Could not withdraw that relationship.' };
  }
}

export async function suggestRelationshipsAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');

  try {
    const outcome = await suggestRelationshipsForCase(db, {
      actor: viewer.actor,
      caseId,
    });
    revalidateCase(caseId);

    if (outcome.candidates.length === 0) {
      return {
        status: 'success',
        message: 'No candidates found.',
        notice:
          'Correlation only proposes a link when the two cases share a verified reference. Nothing was recorded.',
      };
    }

    return {
      status: 'success',
      message: `${outcome.inserted} new suggestion(s); ${outcome.candidates.length} candidate(s) examined.`,
      notice: 'Suggestions are inert until a person confirms them.',
    };
  } catch {
    return { status: 'error', message: 'Could not run correlation for this case.' };
  }
}

export async function acknowledgeCaseAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');

  try {
    const outcome = await acknowledgeCase(db, {
      actor: viewer.actor,
      caseId,
      note: field(formData, 'note') || undefined,
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(caseId);
    return {
      status: 'success',
      message: 'Case acknowledged.',
      notice: 'The acknowledgement time is recorded against the SLA clock.',
    };
  } catch {
    return { status: 'error', message: 'Could not acknowledge that case.' };
  }
}

export async function pauseSlaAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');

  try {
    const outcome = await pauseSlaClock(db, {
      actor: viewer.actor,
      caseId,
      reason: field(formData, 'reason'),
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(caseId);
    return {
      status: 'success',
      message: 'Clock paused.',
      notice: 'Remaining time is frozen and the reason is on the case timeline.',
    };
  } catch {
    return { status: 'error', message: 'Could not pause that clock.' };
  }
}

export async function resumeSlaAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canWriteSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');

  try {
    const outcome = await resumeSlaClock(db, { actor: viewer.actor, caseId });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(caseId);
    return {
      status: 'success',
      message: 'Clock resumed.',
      notice: 'The paused time is banked against the deadlines, not discarded.',
    };
  } catch {
    return { status: 'error', message: 'Could not resume that clock.' };
  }
}

export async function acknowledgeEscalationAction(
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
    const outcome = await acknowledgeEscalation(db, {
      actor: viewer.actor,
      escalationId: field(formData, 'escalationId'),
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(field(formData, 'caseId'));
    return { status: 'success', message: 'Escalation acknowledged.' };
  } catch {
    return { status: 'error', message: 'Could not acknowledge that escalation.' };
  }
}

export async function resolveEscalationAction(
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
    const outcome = await resolveEscalation(db, {
      actor: viewer.actor,
      escalationId: field(formData, 'escalationId'),
      note: field(formData, 'note'),
    });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidateCase(field(formData, 'caseId'));
    return {
      status: 'success',
      message: 'Escalation resolved.',
      notice: 'The resolution note is stored with the escalation.',
    };
  } catch {
    return { status: 'error', message: 'Could not resolve that escalation.' };
  }
}
