'use server';

import { revalidatePath } from 'next/cache';
import { requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import {
  canReadSecurity,
  createSecurityCase,
  processSecurityQueue,
  recordFindingReview,
} from '@/modules/olaji/admin';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

/**
 * OLAJI server actions. Each one re-checks the caller's permission and the
 * double-submit token: a hidden form field is never the authority.
 */

function forbidden(): ActionResult {
  return {
    status: 'error',
    message: 'Security intelligence is limited to platform security staff.',
  };
}

export async function processSecurityQueueAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const outcome = await processSecurityQueue(db, { actor: viewer.actor });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidatePath('/admin/security');
    revalidatePath('/admin/security/cases');

    const { audit, evaluation } = outcome;
    return {
      status: 'success',
      message: `Examined ${evaluation.examined} pending event(s); ${evaluation.findingsCreated} finding(s) created.`,
      details: [
        `${audit.scanned} audit record(s) read, ${audit.inserted} new security event(s), ${audit.duplicate} already known.`,
        evaluation.failed > 0
          ? `${evaluation.failed} event(s) failed evaluation and are listed below.`
          : 'No evaluation failures.',
      ],
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function reviewFindingAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const findingId = field(formData, 'findingId');
  const status = field(formData, 'status');
  if (status !== 'in_review' && status !== 'confirmed' && status !== 'dismissed') {
    return { status: 'error', message: 'Choose a review decision.' };
  }

  try {
    const result = await recordFindingReview(db, {
      actor: viewer.actor,
      findingId,
      status,
      note: field(formData, 'note'),
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        fieldErrors: result.code === 'invalid' ? { note: ['At least 10 characters.'] } : undefined,
      };
    }

    revalidatePath('/admin/security');
    revalidatePath(`/admin/security/findings/${findingId}`);
    return {
      status: 'success',
      message:
        result.status === 'in_review'
          ? 'Marked as in review. This changes nothing about the subject’s access.'
          : `Finding ${result.status}. The decision and your note are recorded in the audit trail.`,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function openSecurityCaseAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const findingIds = formData
    .getAll('findingId')
    .filter((value): value is string => typeof value === 'string' && value.length > 0);

  try {
    const result = await createSecurityCase(db, {
      actor: viewer.actor,
      title: field(formData, 'title'),
      summary: field(formData, 'summary') || undefined,
      findingIds,
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        fieldErrors: result.code === 'invalid' ? result.fieldErrors : undefined,
      };
    }

    revalidatePath('/admin/security');
    revalidatePath('/admin/security/cases');
    if (findingIds[0]) revalidatePath(`/admin/security/findings/${findingIds[0]}`);

    return { status: 'success', message: `Case ${result.reference} opened.` };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}
