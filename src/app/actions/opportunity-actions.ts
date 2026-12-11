'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import {
  createOpportunityDraft,
  expireDueOpportunities,
  reviewOpportunity,
  setEligibilityRequirements,
  submitOpportunityForReview,
  updateOpportunity,
  verifyOpportunity,
  withdrawOpportunity,
} from '@/modules/opportunities/admin-service';
import {
  createCategory,
  updateCategory,
  updateFundingTypeDefinition,
} from '@/modules/taxonomy/service';
import type { FundingType, VerificationMethod } from '@/server/db/schema/enums';
import { checkbox, opportunityFormValues } from '@/modules/opportunities/form-values';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

const VERIFICATION_METHODS: readonly VerificationMethod[] = [
  'manual_review',
  'document_check',
  'provider_confirmation',
  'automated_check',
];

function forbiddenResult(): ActionResult {
  return {
    status: 'error',
    message: 'You do not have permission to perform this action.',
  };
}

function failedResult(result: {
  message: string;
  fieldErrors?: Record<string, string[]>;
  blockers?: string[];
}): ActionResult {
  return {
    status: 'error',
    message: result.message,
    fieldErrors: result.fieldErrors,
    details: result.blockers,
  };
}

export async function createOpportunityAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();

  try {
    const result = await createOpportunityDraft(db, {
      actor: viewer.actor,
      values: opportunityFormValues(formData),
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/opportunities');
    redirect(`/admin/opportunities/${result.id}?created=1`);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function updateOpportunityAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const opportunityId = field(formData, 'opportunityId');
  const meta = await getRequestMeta();

  try {
    const result = await updateOpportunity(db, {
      actor: viewer.actor,
      opportunityId,
      values: opportunityFormValues(formData),
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/opportunities');
    revalidatePath(`/admin/opportunities/${opportunityId}`);
    revalidatePath('/opportunities');

    return {
      status: 'success',
      message: 'Saved.',
      notice: result.revalidationRequired
        ? 'Critical details changed, so the record returned to review and needs re-verification before it can be published again.'
        : undefined,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function opportunityLifecycleAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const opportunityId = field(formData, 'opportunityId');
  const intent = field(formData, 'intent');
  const notes = field(formData, 'notes');
  const meta = await getRequestMeta();

  try {
    let message = '';

    if (intent === 'submit') {
      const result = await submitOpportunityForReview(db, {
        actor: viewer.actor,
        opportunityId,
        ipHash: meta.ipHash,
      });
      if (!result.ok) return failedResult(result);
      message = 'Submitted for review.';
    } else if (intent === 'approve' || intent === 'reject') {
      const result = await reviewOpportunity(db, {
        actor: viewer.actor,
        opportunityId,
        decision: intent,
        notes,
        ipHash: meta.ipHash,
      });
      if (!result.ok) return failedResult(result);
      message =
        intent === 'approve'
          ? 'Approved and published. It is now visible in the public catalogue.'
          : 'Rejected and returned to the author.';
    } else if (intent === 'withdraw') {
      const result = await withdrawOpportunity(db, {
        actor: viewer.actor,
        opportunityId,
        reason: notes,
        ipHash: meta.ipHash,
      });
      if (!result.ok) return failedResult(result);
      message = 'Withdrawn. It is no longer visible in the public catalogue.';
    } else if (intent === 'expire') {
      const result = await expireDueOpportunities(db);
      message =
        result.expired === 0
          ? 'No published opportunity has passed its deadline.'
          : `Marked ${result.expired} opportunity record(s) as expired.`;
    } else {
      return { status: 'error', message: 'That action is not recognised.' };
    }

    revalidatePath('/admin/opportunities');
    revalidatePath(`/admin/opportunities/${opportunityId}`);
    revalidatePath('/opportunities');

    return { status: 'success', message };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function verifyOpportunityAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const opportunityId = field(formData, 'opportunityId');
  const method = field(formData, 'method');
  const evidenceUrl = field(formData, 'evidenceUrl');
  const notes = field(formData, 'notes');
  const meta = await getRequestMeta();

  const resolvedMethod = VERIFICATION_METHODS.includes(method as VerificationMethod)
    ? (method as VerificationMethod)
    : 'manual_review';

  try {
    const result = await verifyOpportunity(db, {
      actor: viewer.actor,
      opportunityId,
      method: resolvedMethod,
      notes,
      evidenceUrl: evidenceUrl || undefined,
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath(`/admin/opportunities/${opportunityId}`);
    return { status: 'success', message: 'Verification recorded.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function saveEligibilityAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const opportunityId = field(formData, 'opportunityId');
  const raw = field(formData, 'requirements');

  let requirements: unknown;
  try {
    requirements = raw ? JSON.parse(raw) : [];
  } catch {
    return {
      status: 'error',
      message: 'The eligibility list could not be read. Reload and retry.',
    };
  }

  const meta = await getRequestMeta();

  try {
    const result = await setEligibilityRequirements(db, {
      actor: viewer.actor,
      opportunityId,
      requirements,
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath(`/admin/opportunities/${opportunityId}`);
    return { status: 'success', message: `Saved ${result.count} eligibility requirement(s).` };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function createCategoryAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();

  try {
    const result = await createCategory(db, {
      actor: viewer.actor,
      values: {
        slug: field(formData, 'slug'),
        name: field(formData, 'name'),
        description: field(formData, 'description'),
        parentId: field(formData, 'parentId') || undefined,
        sortOrder: field(formData, 'sortOrder') || 0,
        isActive: checkbox(formData, 'isActive'),
      },
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/taxonomy');
    revalidatePath('/opportunities');
    return { status: 'success', message: 'Category created.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function updateCategoryAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();

  try {
    const result = await updateCategory(db, {
      actor: viewer.actor,
      categoryId: field(formData, 'categoryId'),
      values: {
        slug: field(formData, 'slug'),
        name: field(formData, 'name'),
        description: field(formData, 'description'),
        parentId: field(formData, 'parentId') || undefined,
        sortOrder: field(formData, 'sortOrder') || 0,
        isActive: checkbox(formData, 'isActive'),
      },
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/taxonomy');
    revalidatePath('/opportunities');
    return { status: 'success', message: 'Category updated.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function updateFundingTypeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();

  try {
    const result = await updateFundingTypeDefinition(db, {
      actor: viewer.actor,
      code: field(formData, 'code') as FundingType,
      values: {
        label: field(formData, 'label'),
        description: field(formData, 'description'),
        sortOrder: field(formData, 'sortOrder') || 0,
        isActive: checkbox(formData, 'isActive'),
      },
      ipHash: meta.ipHash,
    });

    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/taxonomy');
    revalidatePath('/opportunities');
    return { status: 'success', message: 'Funding type updated.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}
