'use server';

import { revalidatePath } from 'next/cache';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { updateOrganisationSecuritySettings } from '@/modules/olaji/organisation/settings';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

const SETTINGS_FIELDS = ['organisationId', 'slug', 'contactUserId', 'memberDetail'] as const;

/**
 * Changes one organisation's security preferences.
 *
 * The organisation is named by id, and the service re-checks the actor's active
 * membership of *that* id before writing. A request that swaps the id for
 * another organisation is refused with the same message a non-member sees.
 */
export async function updateOrganisationSecuritySettingsAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const values = Object.fromEntries(
    SETTINGS_FIELDS.map((name) => [name, field(formData, name) ?? '']),
  ) as Record<(typeof SETTINGS_FIELDS)[number], string>;

  const organisationId = values.organisationId;
  const slug = values.slug;
  if (!organisationId || !/^[0-9a-f-]{36}$/i.test(organisationId)) {
    return { status: 'error', message: 'That organisation could not be identified.' };
  }
  if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    return { status: 'error', message: 'That organisation could not be identified.' };
  }

  const contactRaw = values.contactUserId.trim();
  const memberDetail = values.memberDetail === 'detailed' ? 'detailed' : 'summary';
  const notifyNewFindings = formData.get('notifyNewFindings') === 'on';

  const meta = await getRequestMeta();

  try {
    const result = await updateOrganisationSecuritySettings(db, {
      actor: viewer.actor,
      organisationId,
      values: {
        contactUserId: contactRaw === '' ? null : contactRaw,
        notifyNewFindings,
        memberDetail,
      },
      ipHash: meta.ipHash,
    });

    if (!result.ok) {
      return { status: 'error', message: result.message };
    }

    revalidatePath(`/organisations/${slug}/security`);
    revalidatePath(`/organisations/${slug}/security/settings`);

    return {
      status: 'success',
      message: result.changed
        ? 'Security preferences saved.'
        : 'Those preferences were already in place.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) {
      return { status: 'error', message: error.message };
    }
    throw error;
  }
}
