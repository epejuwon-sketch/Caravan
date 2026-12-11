'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import {
  addApplicantTask,
  addMissingRequirements,
  createApplication,
  deleteApplication,
  updateApplicationNotes,
  updateApplicationStatus,
  updateChecklistItem,
} from '@/modules/workspace/applications';
import {
  archiveDocument,
  deleteDocument,
  linkDocumentToApplication,
  updateDocument,
  uploadDocument,
} from '@/modules/workspace/documents';
import { acceptDraft, discardDraft, draftChecklistResponse } from '@/modules/workspace/assistant';
import {
  applicantTaskSchema,
  applicationIdSchema,
  applicationNotesSchema,
  applicationStatusSchema,
  checklistItemSchema,
  createApplicationSchema,
  documentActionSchema,
  documentUpdateSchema,
  documentUploadSchema,
  parseSubmissionDate,
  submissionEvidenceSchema,
} from '@/modules/workspace/validation';
import { MAX_UPLOAD_BYTES } from '@/modules/workspace/upload-policy';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function forbidden(): ActionResult {
  return { status: 'error', message: 'You do not have permission to perform this action.' };
}

function firstError(result: { error?: { issues: { message: string }[] } }): string {
  return result.error?.issues[0]?.message ?? 'Check the values and try again.';
}

function revalidateApplication(applicationId: string): void {
  revalidatePath('/workspace');
  revalidatePath(`/workspace/${applicationId}`);
}

export async function createApplicationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = createApplicationSchema.safeParse({
    opportunitySlug: field(formData, 'opportunitySlug'),
    organisationId: field(formData, 'organisationId') || undefined,
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const meta = await getRequestMeta();
  let applicationId: string | null = null;

  try {
    const result = await createApplication(db, {
      actor: viewer.actor,
      opportunitySlug: parsed.data.opportunitySlug,
      organisationId: parsed.data.organisationId ?? null,
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };
    applicationId = result.applicationId;
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }

  revalidatePath('/workspace');
  redirect(`/workspace/${applicationId}`);
}

export async function updateStatusAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  if (!UUID.test(applicationId)) return { status: 'error', message: 'Application not found.' };

  const status = applicationStatusSchema.safeParse(field(formData, 'status'));
  if (!status.success) return { status: 'error', message: 'Choose a status.' };

  const now = new Date();
  let submittedOn: string | null = null;
  let reference: string | null = null;

  if (field(formData, 'submittedOn') || field(formData, 'reference')) {
    const evidence = submissionEvidenceSchema.safeParse({
      submittedOn: field(formData, 'submittedOn'),
      reference: field(formData, 'reference'),
    });
    if (!evidence.success) return { status: 'error', message: firstError(evidence) };
    if (!parseSubmissionDate(evidence.data.submittedOn, now)) {
      return {
        status: 'error',
        message:
          'Use a real past date for the day you submitted. A future date cannot be recorded.',
      };
    }
    submittedOn = evidence.data.submittedOn;
    reference = evidence.data.reference;
  }

  const meta = await getRequestMeta();

  try {
    const result = await updateApplicationStatus(db, {
      actor: viewer.actor,
      applicationId,
      to: status.data,
      submittedOn,
      reference,
      ipHash: meta.ipHash,
      now,
    });
    if (!result.ok) return { status: 'error', message: result.message };
    revalidateApplication(applicationId);
    return { status: 'success', message: 'Status updated.', notice: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function saveNotesAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  if (!UUID.test(applicationId)) return { status: 'error', message: 'Application not found.' };

  const parsed = applicationNotesSchema.safeParse({ notes: field(formData, 'notes') });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const meta = await getRequestMeta();
  const result = await updateApplicationNotes(db, {
    actor: viewer.actor,
    applicationId,
    notes: parsed.data.notes,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(applicationId);
  return { status: 'success', message: 'Notes saved.' };
}

export async function addTaskAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  if (!UUID.test(applicationId)) return { status: 'error', message: 'Application not found.' };

  const parsed = applicantTaskSchema.safeParse({
    title: field(formData, 'title'),
    detail: field(formData, 'detail'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const meta = await getRequestMeta();
  const result = await addApplicantTask(db, {
    actor: viewer.actor,
    applicationId,
    title: parsed.data.title,
    detail: parsed.data.detail,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(applicationId);
  return { status: 'success', message: 'Task added.' };
}

export async function updateChecklistItemAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  if (!UUID.test(applicationId)) return { status: 'error', message: 'Application not found.' };

  const parsed = checklistItemSchema.safeParse({
    itemId: field(formData, 'itemId'),
    isDone: field(formData, 'isDone') === 'true' ? 'true' : 'false',
    response: field(formData, 'response'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const meta = await getRequestMeta();
  const result = await updateChecklistItem(db, {
    actor: viewer.actor,
    applicationId,
    itemId: parsed.data.itemId,
    isDone: parsed.data.isDone === 'true',
    response: parsed.data.response,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(applicationId);
  return { status: 'success', message: 'Checklist updated.' };
}

export async function addMissingRequirementsAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = applicationIdSchema.safeParse({ applicationId: field(formData, 'applicationId') });
  if (!parsed.success) return { status: 'error', message: 'Application not found.' };

  const meta = await getRequestMeta();
  const result = await addMissingRequirements(db, {
    actor: viewer.actor,
    applicationId: parsed.data.applicationId,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(parsed.data.applicationId);
  return { status: 'success', message: 'Checklist updated.', notice: result.notice };
}

export async function deleteApplicationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = applicationIdSchema.safeParse({ applicationId: field(formData, 'applicationId') });
  if (!parsed.success) return { status: 'error', message: 'Application not found.' };

  const meta = await getRequestMeta();
  const result = await deleteApplication(db, {
    actor: viewer.actor,
    applicationId: parsed.data.applicationId,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidatePath('/workspace');
  redirect('/workspace');
}

export async function uploadDocumentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = documentUploadSchema.safeParse({
    category: field(formData, 'category'),
    description: field(formData, 'description'),
    applicationId: field(formData, 'applicationId') || undefined,
    supersedesId: field(formData, 'supersedesId') || undefined,
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { status: 'error', message: 'Choose a file to upload.' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { status: 'error', message: 'Files must be 25 MiB or smaller.' };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = await getRequestMeta();

  try {
    const result = await uploadDocument(db, {
      actor: viewer.actor,
      fileName: file.name,
      declaredMime: file.type,
      bytes,
      category: parsed.data.category,
      description: parsed.data.description,
      applicationId: parsed.data.applicationId ?? null,
      supersedesId: parsed.data.supersedesId ?? null,
      ipHash: meta.ipHash,
    });
    if (!result.ok) return { status: 'error', message: result.message };

    if (parsed.data.applicationId) revalidateApplication(parsed.data.applicationId);
    revalidatePath('/workspace/documents');

    return { status: 'success', message: 'Document uploaded.', notice: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function updateDocumentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = documentUpdateSchema.safeParse({
    documentId: field(formData, 'documentId'),
    category: field(formData, 'category'),
    description: field(formData, 'description'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const meta = await getRequestMeta();
  const result = await updateDocument(db, {
    actor: viewer.actor,
    documentId: parsed.data.documentId,
    category: parsed.data.category,
    description: parsed.data.description,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidatePath('/workspace/documents');
  return { status: 'success', message: 'Document saved.' };
}

export async function archiveDocumentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = documentActionSchema.safeParse({ documentId: field(formData, 'documentId') });
  if (!parsed.success) return { status: 'error', message: 'Document not found.' };

  const meta = await getRequestMeta();
  const result = await archiveDocument(db, {
    actor: viewer.actor,
    documentId: parsed.data.documentId,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidatePath('/workspace/documents');
  return { status: 'success', message: 'Document archived.' };
}

export async function deleteDocumentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const parsed = documentActionSchema.safeParse({ documentId: field(formData, 'documentId') });
  if (!parsed.success) return { status: 'error', message: 'Document not found.' };

  const meta = await getRequestMeta();
  const result = await deleteDocument(db, {
    actor: viewer.actor,
    documentId: parsed.data.documentId,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidatePath('/workspace/documents');
  return { status: 'success', message: 'Document deleted.' };
}

export async function linkDocumentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const documentId = field(formData, 'documentId');
  const applicationId = field(formData, 'applicationId');
  if (!UUID.test(documentId) || !UUID.test(applicationId)) {
    return { status: 'error', message: 'Choose a document and an application.' };
  }

  const meta = await getRequestMeta();
  const result = await linkDocumentToApplication(db, {
    actor: viewer.actor,
    documentId,
    applicationId,
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(applicationId);
  revalidatePath('/workspace/documents');
  return { status: 'success', message: 'Document attached.' };
}

export async function draftResponseAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  const itemId = field(formData, 'itemId');
  if (!UUID.test(applicationId) || !UUID.test(itemId)) {
    return { status: 'error', message: 'Checklist item not found.' };
  }

  const meta = await getRequestMeta();

  try {
    const result = await draftChecklistResponse(db, {
      actor: viewer.actor,
      applicationId,
      itemId,
      ipHash: meta.ipHash,
    });
    if (!result.ok) return { status: 'error', message: result.message };

    revalidateApplication(applicationId);
    return {
      status: 'success',
      message: 'Draft generated.',
      notice: 'Review and edit it. It is not your saved answer until you accept it.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function acceptDraftAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  const itemId = field(formData, 'itemId');
  if (!UUID.test(applicationId) || !UUID.test(itemId)) {
    return { status: 'error', message: 'Checklist item not found.' };
  }

  const meta = await getRequestMeta();
  const result = await acceptDraft(db, {
    actor: viewer.actor,
    applicationId,
    itemId,
    editedResponse: field(formData, 'response'),
    ipHash: meta.ipHash,
  });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(applicationId);
  return { status: 'success', message: 'Response saved.' };
}

export async function discardDraftAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const applicationId = field(formData, 'applicationId');
  const itemId = field(formData, 'itemId');
  if (!UUID.test(applicationId) || !UUID.test(itemId)) {
    return { status: 'error', message: 'Checklist item not found.' };
  }

  const result = await discardDraft(db, { actor: viewer.actor, applicationId, itemId });
  if (!result.ok) return { status: 'error', message: result.message };

  revalidateApplication(applicationId);
  return { status: 'success', message: 'Draft discarded.' };
}
