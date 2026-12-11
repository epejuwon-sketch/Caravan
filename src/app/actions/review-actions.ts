'use server';

import { revalidatePath } from 'next/cache';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import {
  addInternalNote,
  archiveCriterion,
  assignReviewer,
  completeReview,
  createCriterion,
  removeReviewer,
  reopenReview,
  requestInformation,
  respondToInformationRequest,
  saveAssessment,
  updateCriterion,
} from '@/modules/reviews/service';
import { draftReviewSummary } from '@/modules/reviews/assistant';
import {
  assessmentSchema,
  assignReviewerSchema,
  completeReviewSchema,
  criterionInputSchema,
  criterionUpdateSchema,
  informationRequestSchema,
  informationResponseSchema,
  internalNoteSchema,
} from '@/modules/reviews/validation';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

function forbidden(): ActionResult {
  return { status: 'error', message: 'You do not have permission to perform this action.' };
}

function firstError(result: { error?: { issues: { message: string }[] } }): string {
  return result.error?.issues[0]?.message ?? 'Check the values and try again.';
}

function revalidateReview(slug: string, applicationId: string): void {
  revalidatePath(`/organisations/${slug}/reviews`);
  revalidatePath(`/organisations/${slug}/reviews/${applicationId}`);
  revalidatePath(`/organisations/${slug}/dashboard`);
  revalidatePath(`/organisations/${slug}/applications`);
  revalidatePath(`/organisations/${slug}/activity`);
  // The applicant sees shared information requests on their own application page.
  revalidatePath(`/workspace/${applicationId}`);
  revalidatePath('/workspace');
  revalidatePath('/notifications');
}

function outcome(result: { ok: boolean; notice?: string; message?: string }): ActionResult {
  return result.ok
    ? { status: 'success', message: result.notice ?? 'Saved.' }
    : { status: 'error', message: result.message ?? 'That action could not be completed.' };
}

export async function assignReviewerAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = assignReviewerSchema.safeParse({
    reviewerUserId: field(formData, 'reviewerUserId'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await assignReviewer(db, {
      actor: context.actor,
      applicationId,
      reviewerUserId: parsed.data.reviewerUserId,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function removeReviewerAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = assignReviewerSchema.safeParse({
    reviewerUserId: field(formData, 'reviewerUserId'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await removeReviewer(db, {
      actor: context.actor,
      applicationId,
      reviewerUserId: parsed.data.reviewerUserId,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function saveAssessmentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = assessmentSchema.safeParse({
    criterionId: field(formData, 'criterionId'),
    verdict: field(formData, 'verdict'),
    note: field(formData, 'note'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await saveAssessment(db, {
      actor: context.actor,
      applicationId,
      criterionId: parsed.data.criterionId,
      verdict: parsed.data.verdict,
      note: parsed.data.note,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function addInternalNoteAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = internalNoteSchema.safeParse({ body: field(formData, 'body') });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await addInternalNote(db, {
      actor: context.actor,
      applicationId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function requestInformationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = informationRequestSchema.safeParse({ body: field(formData, 'body') });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await requestInformation(db, {
      actor: context.actor,
      applicationId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function respondToInformationRequestAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = informationResponseSchema.safeParse({
    parentId: field(formData, 'parentId'),
    body: field(formData, 'body'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await respondToInformationRequest(db, {
      actor: context.actor,
      applicationId,
      parentId: parsed.data.parentId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function completeReviewAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = completeReviewSchema.safeParse({
    recommendation: field(formData, 'recommendation'),
    summary: field(formData, 'summary'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await completeReview(db, {
      actor: context.actor,
      applicationId,
      recommendation: parsed.data.recommendation,
      summary: parsed.data.summary,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function reopenReviewAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const applicationId = field(formData, 'applicationId');
  const slug = field(formData, 'slug');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await reopenReview(db, {
      actor: context.actor,
      applicationId,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateReview(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function createCriterionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = criterionInputSchema.safeParse({
    title: field(formData, 'title'),
    description: field(formData, 'description'),
    isRequired: field(formData, 'isRequired') || 'true',
    weight: field(formData, 'weight') || '1',
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const slug = field(formData, 'slug');
  const organisationId = field(formData, 'organisationId');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await createCriterion(db, {
      actor: context.actor,
      organisationId,
      title: parsed.data.title,
      description: parsed.data.description,
      isRequired: parsed.data.isRequired === 'true',
      weight: parsed.data.weight,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidatePath(`/organisations/${slug}/reviews/criteria`);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function updateCriterionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = criterionUpdateSchema.safeParse({
    criterionId: field(formData, 'criterionId'),
    title: field(formData, 'title'),
    description: field(formData, 'description'),
    isRequired: field(formData, 'isRequired') || 'true',
    weight: field(formData, 'weight') || '1',
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const slug = field(formData, 'slug');
  const organisationId = field(formData, 'organisationId');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await updateCriterion(db, {
      actor: context.actor,
      organisationId,
      criterionId: parsed.data.criterionId,
      title: parsed.data.title,
      description: parsed.data.description,
      isRequired: parsed.data.isRequired === 'true',
      weight: parsed.data.weight,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidatePath(`/organisations/${slug}/reviews/criteria`);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function archiveCriterionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const criterionId = field(formData, 'criterionId');
  const slug = field(formData, 'slug');
  const organisationId = field(formData, 'organisationId');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await archiveCriterion(db, {
      actor: context.actor,
      organisationId,
      criterionId,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidatePath(`/organisations/${slug}/reviews/criteria`);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

/** Returns generated text in `details`; nothing is saved until a reviewer saves it. */
export async function draftReviewSummaryAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const applicationId = field(formData, 'applicationId');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const context = await requireViewer();
    const meta = await getRequestMeta();
    const result = await draftReviewSummary(db, {
      actor: context.actor,
      applicationId,
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };

    return {
      status: 'success',
      message: 'Generated draft. Read it, correct it, then save it as a note if it is accurate.',
      details: result.draft.split('\n').filter((line) => line.trim().length > 0),
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}
