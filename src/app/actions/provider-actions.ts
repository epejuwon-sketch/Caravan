'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import { opportunityFormValues } from '@/modules/opportunities/form-values';
import {
  approveProviderVerification,
  rejectProviderVerification,
  reinstateProviderVerification,
  revokeProviderVerification,
  submitProviderVerification,
  suspendProviderVerification,
} from '@/modules/provider/verification';
import {
  createProviderProgramme,
  setProviderProgrammeRequirements,
  submitProviderProgramme,
  updateProviderProgramme,
  withdrawProviderProgramme,
} from '@/modules/provider/programmes';
import {
  addProviderNote,
  assignProviderReviewer,
  recordProviderDecision,
  releaseProviderDecision,
  removeProviderReviewer,
  requestProviderInformation,
  respondToProviderRequest,
  sendProviderMessage,
} from '@/modules/provider/applications';
import { createPartnerGrant, revokePartnerGrant } from '@/modules/provider/partners';
import { draftProviderAssessmentSummary, draftProviderMessage } from '@/modules/provider/assistant';
import {
  partnerGrantSchema,
  providerDecisionSchema,
  providerDraftSchema,
  providerInformationRequestSchema,
  providerInformationResponseSchema,
  providerMessageSchema,
  providerReviewerSchema,
  providerVerificationSchema,
  providerWithdrawalSchema,
} from '@/modules/provider/validation';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

function forbidden(): ActionResult {
  return { status: 'error', message: 'You do not have permission to perform this action.' };
}

function firstError(result: { error?: { issues: { message: string }[] } }): string {
  return result.error?.issues[0]?.message ?? 'Check the values and try again.';
}

function outcome(result: {
  ok: boolean;
  notice?: string;
  message?: string;
  fieldErrors?: Record<string, string[]>;
  blockers?: string[];
}): ActionResult {
  return result.ok
    ? { status: 'success', message: result.notice ?? 'Saved.' }
    : {
        status: 'error',
        message: result.message ?? 'That action could not be completed.',
        fieldErrors: result.fieldErrors,
        details: result.blockers,
      };
}

function revalidateProvider(slug: string): void {
  revalidatePath('/provider');
  revalidatePath(`/provider/${slug}`);
  revalidatePath(`/provider/${slug}/programmes`);
  revalidatePath(`/provider/${slug}/applications`);
  revalidatePath(`/provider/${slug}/verification`);
  revalidatePath('/opportunities');
  revalidatePath('/notifications');
}

function revalidateProviderApplication(slug: string, applicationId: string): void {
  revalidateProvider(slug);
  revalidatePath(`/provider/${slug}/applications/${applicationId}`);
  revalidatePath(`/workspace/${applicationId}`);
  revalidatePath('/workspace');
}

export async function submitProviderVerificationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerVerificationSchema.safeParse({
    evidenceReference: field(formData, 'evidenceReference'),
    websiteUrl: field(formData, 'websiteUrl'),
    description: field(formData, 'description'),
    providerType: field(formData, 'providerType') || undefined,
  });
  if (!parsed.success) {
    return { status: 'error', message: firstError(parsed), fieldErrors: {} };
  }

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await submitProviderVerification(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      providerType: parsed.data.providerType,
      websiteUrl: parsed.data.websiteUrl,
      description: parsed.data.description,
      evidenceReference: parsed.data.evidenceReference,
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidateProvider(field(formData, 'slug'));
      revalidatePath('/admin/providers');
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

type VerificationHandler = (
  db: Parameters<typeof approveProviderVerification>[0],
  input: {
    actor: Parameters<typeof approveProviderVerification>[1]['actor'];
    accountId: string;
    note: string;
    ipHash?: string | null;
  },
) => ReturnType<typeof approveProviderVerification>;

async function verificationDecision(
  formData: FormData,
  handler: VerificationHandler,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await handler(db, {
      actor: viewer.actor,
      accountId: field(formData, 'accountId'),
      note: field(formData, 'note'),
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidatePath('/admin/providers');
      revalidatePath('/provider');
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function approveProviderAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  return verificationDecision(formData, approveProviderVerification);
}

export async function rejectProviderAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  return verificationDecision(formData, rejectProviderVerification);
}

export async function suspendProviderAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  return verificationDecision(formData, suspendProviderVerification);
}

export async function reinstateProviderAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  return verificationDecision(formData, reinstateProviderVerification);
}

export async function revokeProviderAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  return verificationDecision(formData, revokeProviderVerification);
}

export async function createProviderProgrammeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationSlug = field(formData, 'organisationSlug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await createProviderProgramme(db, {
      actor: viewer.actor,
      organisationSlug,
      values: opportunityFormValues(formData),
      ipHash: meta.ipHash,
    });
    if (!result.ok) return outcome(result);

    revalidateProvider(organisationSlug);
    redirect(`/provider/${organisationSlug}/programmes/${result.id}?created=1`);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function updateProviderProgrammeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationSlug = field(formData, 'organisationSlug');
  const opportunityId = field(formData, 'opportunityId');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await updateProviderProgramme(db, {
      actor: viewer.actor,
      organisationSlug,
      opportunityId,
      values: opportunityFormValues(formData),
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidateProvider(organisationSlug);
      revalidatePath(`/provider/${organisationSlug}/programmes/${opportunityId}`);
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function submitProviderProgrammeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationSlug = field(formData, 'organisationSlug');
  const opportunityId = field(formData, 'opportunityId');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await submitProviderProgramme(db, {
      actor: viewer.actor,
      organisationSlug,
      opportunityId,
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidateProvider(organisationSlug);
      revalidatePath(`/provider/${organisationSlug}/programmes/${opportunityId}`);
      revalidatePath('/admin/opportunities');
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function withdrawProviderProgrammeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerWithdrawalSchema.safeParse({
    opportunityId: field(formData, 'opportunityId'),
    reason: field(formData, 'reason'),
  });
  if (!parsed.success) {
    return { status: 'error', message: firstError(parsed) };
  }

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationSlug = field(formData, 'organisationSlug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await withdrawProviderProgramme(db, {
      actor: viewer.actor,
      organisationSlug,
      opportunityId: parsed.data.opportunityId,
      reason: parsed.data.reason,
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidateProvider(organisationSlug);
      revalidatePath(`/provider/${organisationSlug}/programmes/${parsed.data.opportunityId}`);
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function setProviderRequirementsAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationSlug = field(formData, 'organisationSlug');
  const opportunityId = field(formData, 'opportunityId');
  const raw = field(formData, 'requirements');

  let requirements: unknown;
  try {
    requirements = raw ? JSON.parse(raw) : [];
  } catch {
    return { status: 'error', message: 'The requirements are not valid JSON.' };
  }

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await setProviderProgrammeRequirements(db, {
      actor: viewer.actor,
      organisationSlug,
      opportunityId,
      requirements,
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidateProvider(organisationSlug);
      revalidatePath(`/provider/${organisationSlug}/programmes/${opportunityId}`);
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function assignProviderReviewerAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerReviewerSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    reviewerUserId: field(formData, 'reviewerUserId'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await assignProviderReviewer(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      reviewerUserId: parsed.data.reviewerUserId,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, parsed.data.applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function removeProviderReviewerAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerReviewerSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    reviewerUserId: field(formData, 'reviewerUserId'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await removeProviderReviewer(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      reviewerUserId: parsed.data.reviewerUserId,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, parsed.data.applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function addProviderNoteAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerMessageSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    body: field(formData, 'body'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await addProviderNote(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, parsed.data.applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function sendProviderMessageAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerMessageSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    body: field(formData, 'body'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await sendProviderMessage(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, parsed.data.applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function requestProviderInformationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerInformationRequestSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    body: field(formData, 'body'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await requestProviderInformation(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, parsed.data.applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function respondToProviderRequestAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerInformationResponseSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    parentId: field(formData, 'parentId'),
    body: field(formData, 'body'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await respondToProviderRequest(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      parentId: parsed.data.parentId,
      body: parsed.data.body,
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidatePath(`/workspace/${parsed.data.applicationId}`);
      revalidatePath('/workspace');
      revalidatePath('/notifications');
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function recordProviderDecisionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerDecisionSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    decision: field(formData, 'decision'),
    explanation: field(formData, 'explanation'),
    release: field(formData, 'release') === 'on' ? 'true' : 'false',
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await recordProviderDecision(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      decision: parsed.data.decision,
      explanation: parsed.data.explanation,
      release: parsed.data.release === 'true',
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, parsed.data.applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function releaseProviderDecisionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');
  const applicationId = field(formData, 'applicationId');

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await releaseProviderDecision(db, {
      actor: viewer.actor,
      decisionId: field(formData, 'decisionId'),
      ipHash: meta.ipHash,
    });
    if (result.ok) revalidateProviderApplication(slug, applicationId);
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function createPartnerGrantAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = partnerGrantSchema.safeParse({
    organisationId: field(formData, 'organisationId'),
    granteeOrganisationId: field(formData, 'granteeOrganisationId'),
    scope: field(formData, 'scope'),
    targetId: field(formData, 'targetId'),
    note: field(formData, 'note'),
    expiresAt: field(formData, 'expiresAt'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await createPartnerGrant(db, {
      actor: viewer.actor,
      organisationId: parsed.data.organisationId,
      granteeOrganisationId: parsed.data.granteeOrganisationId,
      scope: parsed.data.scope,
      targetId: parsed.data.targetId,
      note: parsed.data.note,
      expiresAt: parsed.data.expiresAt,
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidatePath('/partners');
      revalidatePath(`/organisations/${field(formData, 'organisationSlug')}`);
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function revokePartnerGrantAction(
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
    const result = await revokePartnerGrant(db, {
      actor: viewer.actor,
      grantId: field(formData, 'grantId'),
      ipHash: meta.ipHash,
    });
    if (result.ok) {
      revalidatePath('/partners');
      revalidatePath(`/organisations/${field(formData, 'organisationSlug')}`);
    }
    return outcome(result);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function draftProviderSummaryAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerDraftSchema.safeParse({ applicationId: field(formData, 'applicationId') });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await draftProviderAssessmentSummary(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      ipHash: meta.ipHash,
    });
    if (!result.ok) return { status: 'error', message: result.message };
    return {
      status: 'success',
      message: 'Draft created. Check it before using it.',
      draft: result.draft,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function draftProviderMessageAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const parsed = providerDraftSchema.safeParse({
    applicationId: field(formData, 'applicationId'),
    intent: field(formData, 'intent'),
  });
  if (!parsed.success) return { status: 'error', message: firstError(parsed) };

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const result = await draftProviderMessage(db, {
      actor: viewer.actor,
      applicationId: parsed.data.applicationId,
      intent: parsed.data.intent ?? '',
      ipHash: meta.ipHash,
    });
    if (!result.ok) return { status: 'error', message: result.message };
    return {
      status: 'success',
      message: 'Draft created. Check it before sending.',
      draft: result.draft,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}
