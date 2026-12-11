'use server';

import { revalidatePath } from 'next/cache';
import {
  addEnquiryNote,
  assignEnquiry,
  changeEnquiryStatus,
  SALES_ENQUIRY_STATUSES,
} from '@/modules/billing/enquiries';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import type { SalesEnquiryStatus } from '@/server/db/schema/enums';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

function forbidden(): ActionResult {
  return { status: 'error', message: 'You do not have access to the sales inbox.' };
}

function parseStatus(value: string): SalesEnquiryStatus | null {
  return (SALES_ENQUIRY_STATUSES as readonly string[]).includes(value)
    ? (value as SalesEnquiryStatus)
    : null;
}

/**
 * Sales inbox actions.
 *
 * Every action re-authorises on the server and every change is written with its
 * history and audit row by the module, not here. The form is a convenience; the
 * permission check is the boundary.
 */
export async function changeEnquiryStatusAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const enquiryId = field(formData, 'enquiryId').trim();
    const status = parseStatus(field(formData, 'status'));
    if (!enquiryId) return { status: 'error', message: 'The enquiry could not be identified.' };
    if (!status) return { status: 'error', message: 'Choose a status.' };

    const result = await changeEnquiryStatus(db, {
      actor: viewer.actor,
      enquiryId,
      status,
      ipHash: meta.ipHash,
      now: new Date(),
    });

    if (!result.ok) {
      return { status: 'error', message: result.message };
    }

    revalidatePath('/admin/billing/enquiries');
    revalidatePath(`/admin/billing/enquiries/${enquiryId}`);
    return { status: 'success', message: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function assignEnquiryAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const enquiryId = field(formData, 'enquiryId').trim();
    const assignee = field(formData, 'assigneeUserId').trim();
    if (!enquiryId) return { status: 'error', message: 'The enquiry could not be identified.' };

    const result = await assignEnquiry(db, {
      actor: viewer.actor,
      enquiryId,
      assigneeUserId: assignee || null,
      ipHash: meta.ipHash,
      now: new Date(),
    });

    if (!result.ok) return { status: 'error', message: result.message };

    revalidatePath('/admin/billing/enquiries');
    revalidatePath(`/admin/billing/enquiries/${enquiryId}`);
    return { status: 'success', message: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function addEnquiryNoteAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const enquiryId = field(formData, 'enquiryId').trim();
    const body = field(formData, 'body');
    if (!enquiryId) return { status: 'error', message: 'The enquiry could not be identified.' };

    const result = await addEnquiryNote(db, {
      actor: viewer.actor,
      enquiryId,
      body,
      ipHash: meta.ipHash,
      now: new Date(),
    });

    if (!result.ok) return { status: 'error', message: result.message };

    revalidatePath(`/admin/billing/enquiries/${enquiryId}`);
    return { status: 'success', message: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}
