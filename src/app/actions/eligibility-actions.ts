'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { deleteProfile, saveProfile } from '@/modules/profiles/service';
import { explainMatch, saveMatch } from '@/modules/eligibility/service';
import { loadProfile } from '@/modules/profiles/service';
import { toggleSavedOpportunity } from '@/modules/workspace/saved';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

const PROFILE_FIELDS = [
  'applicantType',
  'countryCode',
  'regionCode',
  'legalStructure',
  'registrationStatus',
  'registrationTypes',
  'foundedYear',
  'businessStage',
  'sectors',
  'teamSize',
  'annualRevenueAmount',
  'annualRevenueCurrencyCode',
  'coFundingCapacityPercent',
  'educationLevel',
  'certifications',
  'projectThemes',
  'fundingPurpose',
  'ageYears',
  'matchingEnabled',
  'useFinancialsForMatching',
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function organisationScope(formData: FormData): string | null | 'invalid' {
  const raw = field(formData, 'organisationId').trim();
  if (raw.length === 0) return null;
  return UUID.test(raw) ? raw : 'invalid';
}

function forbidden(): ActionResult {
  return { status: 'error', message: 'You do not have permission to perform this action.' };
}

export async function saveProfileAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationId = organisationScope(formData);
  if (organisationId === 'invalid') {
    return { status: 'error', message: 'Organisation not found.' };
  }

  const meta = await getRequestMeta();
  const values: Record<string, string | undefined> = {};
  for (const key of PROFILE_FIELDS) values[key] = field(formData, key);

  try {
    const result = await saveProfile(db, {
      actor: viewer.actor,
      organisationId,
      values,
      ipHash: meta.ipHash,
    });

    if (!result.ok) {
      return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
    }
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }

  revalidatePath(organisationId ? '/organisations' : '/profile');
  revalidatePath('/matches');

  return {
    status: 'success',
    message: 'Profile saved.',
    notice: 'Matches are recalculated from this profile every time you open them.',
  };
}

export async function deleteProfileAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const organisationId = organisationScope(formData);
  if (organisationId === 'invalid') {
    return { status: 'error', message: 'Organisation not found.' };
  }

  const meta = await getRequestMeta();

  try {
    const result = await deleteProfile(db, {
      actor: viewer.actor,
      organisationId,
      ipHash: meta.ipHash,
    });
    if (!result.ok) return { status: 'error', message: result.message };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }

  revalidatePath(organisationId ? '/organisations' : '/profile');
  revalidatePath('/matches');

  return {
    status: 'success',
    message: 'Profile deleted.',
    notice: 'Stored evaluations for this profile were removed with it.',
  };
}

export async function saveMatchAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');
  if (!SLUG.test(slug)) return { status: 'error', message: 'Opportunity not found.' };

  const organisationId = organisationScope(formData);
  if (organisationId === 'invalid') return { status: 'error', message: 'Organisation not found.' };

  const meta = await getRequestMeta();

  try {
    const profile = await loadProfile(db, viewer.actor, organisationId);
    if (!profile) {
      return { status: 'error', message: 'Create your applicant profile before saving a match.' };
    }

    const result = await saveMatch(db, {
      actor: viewer.actor,
      profile,
      slug,
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }

  revalidatePath(`/matches/${slug}`);

  return {
    status: 'success',
    message: 'Match saved.',
    notice: 'The evaluation is stored with the profile it was calculated from.',
  };
}

export async function explainMatchAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = field(formData, 'slug');
  if (!SLUG.test(slug)) return { status: 'error', message: 'Opportunity not found.' };

  const organisationId = organisationScope(formData);
  if (organisationId === 'invalid') return { status: 'error', message: 'Organisation not found.' };

  const meta = await getRequestMeta();
  let conversationId: string | null = null;

  try {
    const profile = await loadProfile(db, viewer.actor, organisationId);
    if (!profile) {
      return { status: 'error', message: 'Create your applicant profile before asking AURIELA.' };
    }

    const result = await explainMatch(db, {
      actor: viewer.actor,
      profile,
      slug,
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };
    conversationId = result.conversationId;
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }

  redirect(`/auriela/${conversationId}`);
}

export async function toggleSavedOpportunityAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const opportunityId = field(formData, 'opportunityId');
  if (!UUID.test(opportunityId)) return { status: 'error', message: 'Opportunity not found.' };

  const save = field(formData, 'intent') === 'save';
  const meta = await getRequestMeta();

  const result = await toggleSavedOpportunity(db, {
    actor: viewer.actor,
    opportunityId,
    save,
    ipHash: meta.ipHash,
  });

  if (!result.ok) return { status: 'error', message: result.message };

  revalidatePath('/matches');

  return { status: 'success', message: save ? 'Saved.' : 'Removed from saved.' };
}
