'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import {
  acceptInvitation,
  changeMemberRole,
  createOrganisation,
  declineInvitation,
  inviteMember,
  leaveOrganisation,
  removeMember,
  revokeInvitation,
  transferOwnership,
  updateOrganisation,
} from '@/modules/organisations/service';
import type { OrganisationMemberRole } from '@/server/db/schema/enums';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb, values } from './helpers';

const ORGANISATION_FIELDS = [
  'name',
  'type',
  'countryCode',
  'description',
  'websiteUrl',
  'registrationNumber',
] as const;

function safeSlug(value: string): string | null {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) ? value : null;
}

function forbiddenResult(): ActionResult {
  return {
    status: 'error',
    message: 'You do not have permission to perform this action.',
  };
}

export async function createOrganisationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await createOrganisation(db, {
    actor: viewer.actor,
    values: values(formData, ORGANISATION_FIELDS),
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
  }

  redirect(`/organisations/${result.slug}`);
}

export async function updateOrganisationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = safeSlug(field(formData, 'slug'));
  if (!slug) return { status: 'error', message: 'Organisation not found.' };

  const meta = await getRequestMeta();

  try {
    const result = await updateOrganisation(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      values: values(formData, ORGANISATION_FIELDS),
      ipHash: meta.ipHash,
    });

    if (!result.ok) {
      return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
    }
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }

  revalidatePath(`/organisations/${slug}`);
  revalidatePath(`/organisations/${slug}/settings`);
  return { status: 'success', message: 'Organisation updated.' };
}

export async function inviteMemberAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = safeSlug(field(formData, 'slug'));
  if (!slug) return { status: 'error', message: 'Organisation not found.' };

  const meta = await getRequestMeta();

  try {
    const result = await inviteMember(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      values: values(formData, ['email', 'role']),
      ipHash: meta.ipHash,
    });

    if (!result.ok) {
      return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
    }

    revalidatePath(`/organisations/${slug}`);

    return {
      status: 'success',
      message:
        result.delivery.provider === 'outbox'
          ? 'Invitation created. The link is stored in the development outbox, not emailed.'
          : result.delivery.delivered
            ? 'Invitation sent.'
            : 'Invitation created, but no email was sent.',
      notice: result.delivery.delivered ? undefined : result.delivery.reason,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function revokeInvitationAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  const slug = safeSlug(field(formData, 'slug'));
  if (csrfError || !slug) redirect('/organisations');

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) redirect(`/organisations/${slug}`);

  try {
    await revokeInvitation(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      invitationId: field(formData, 'invitationId'),
    });
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
  }

  revalidatePath(`/organisations/${slug}`);
  redirect(`/organisations/${slug}?invitationRevoked=1`);
}

export async function changeMemberRoleAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = safeSlug(field(formData, 'slug'));
  if (!slug) return { status: 'error', message: 'Organisation not found.' };

  const role = field(formData, 'role');
  const allowedRoles: OrganisationMemberRole[] = ['owner', 'admin', 'reviewer', 'member'];
  if (!allowedRoles.includes(role as OrganisationMemberRole)) {
    return { status: 'error', message: 'Choose a valid role.' };
  }

  try {
    const result = await changeMemberRole(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      membershipId: field(formData, 'membershipId'),
      role: role as OrganisationMemberRole,
    });

    if (!result.ok) {
      return { status: 'error', message: result.message };
    }
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }

  revalidatePath(`/organisations/${slug}`);
  return { status: 'success', message: 'Member role updated.' };
}

export async function removeMemberAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  const slug = safeSlug(field(formData, 'slug'));
  if (csrfError || !slug) redirect('/organisations');

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) redirect(`/organisations/${slug}`);

  try {
    await removeMember(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      membershipId: field(formData, 'membershipId'),
    });
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
  }

  revalidatePath(`/organisations/${slug}`);
  redirect(`/organisations/${slug}?memberRemoved=1`);
}

export async function leaveOrganisationAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  const slug = safeSlug(field(formData, 'slug'));
  if (csrfError || !slug) redirect('/organisations');

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) redirect(`/organisations/${slug}`);

  const result = await leaveOrganisation(db, {
    userId: viewer.user.id,
    organisationId: field(formData, 'organisationId'),
  });

  revalidatePath('/organisations');

  if (!result.ok) {
    redirect(`/organisations/${slug}?leaveBlocked=1`);
  }

  redirect('/organisations?left=1');
}

export async function transferOwnershipAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const slug = safeSlug(field(formData, 'slug'));
  if (!slug) return { status: 'error', message: 'Organisation not found.' };

  try {
    const result = await transferOwnership(db, {
      actor: viewer.actor,
      organisationId: field(formData, 'organisationId'),
      targetMembershipId: field(formData, 'membershipId'),
    });

    if (!result.ok) {
      return { status: 'error', message: result.message };
    }
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }

  revalidatePath(`/organisations/${slug}`);
  return { status: 'success', message: 'Ownership transferred. You are now an admin.' };
}

export async function acceptInvitationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await acceptInvitation(db, {
    user: { id: viewer.user.id, email: viewer.user.email },
    token: field(formData, 'token'),
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message };
  }

  redirect(`/organisations/${result.organisationSlug}?joined=1`);
}

export async function declineInvitationAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) redirect('/account');

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) redirect('/account');

  await declineInvitation(db, {
    user: { id: viewer.user.id, email: viewer.user.email },
    token: field(formData, 'token'),
  });

  revalidatePath('/account');
  redirect('/account?invitationDeclined=1');
}
