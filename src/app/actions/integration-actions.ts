'use server';

import { revalidatePath } from 'next/cache';
import { requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import {
  createIntegrationClient,
  resumeIntegrationClient,
  revokeIntegrationClient,
  setKillSwitch,
  suspendIntegrationClient,
} from '@/modules/integration/clients';
import {
  approveProposedAction,
  rejectProposedAction,
} from '@/modules/integration/proposed-actions';
import { issueIntegrationToken, revokeIntegrationToken } from '@/modules/integration/tokens';
import { INTEGRATION_SCOPES } from '@/modules/integration/capabilities';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

function forbidden(): ActionResult {
  return { status: 'error', message: 'Only the platform owner can manage integrations.' };
}

function revalidateIntegration(slug?: string): void {
  revalidatePath('/admin/integrations');
  if (slug) revalidatePath(`/admin/integrations/${slug}`);
  revalidatePath('/admin/integrations/actions');
}

export async function createIntegrationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canPlatform(viewer.actor.platformRole, 'platform.integrations.manage')) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const scopes = formData
    .getAll('scopes')
    .filter((value): value is string => typeof value === 'string')
    .filter((value) => (INTEGRATION_SCOPES as readonly string[]).includes(value));

  const result = await createIntegrationClient(db, {
    actor: viewer.actor,
    values: {
      slug: field(formData, 'slug'),
      name: field(formData, 'name'),
      description: field(formData, 'description') || undefined,
      ownerUserId: field(formData, 'ownerUserId'),
      organisationId: field(formData, 'organisationId') || undefined,
      scopes,
    },
  });

  if (!result.ok) {
    return result.code === 'validation'
      ? {
          status: 'error',
          message: 'Check the highlighted fields.',
          fieldErrors: result.fieldErrors,
        }
      : {
          status: 'error',
          message: 'message' in result ? result.message : 'That principal could not be created.',
        };
  }

  revalidateIntegration(result.slug);
  return {
    status: 'success',
    message: `Integration "${result.slug}" created. It has no token yet, so it cannot connect.`,
  };
}

export async function issueTokenAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canPlatform(viewer.actor.platformRole, 'platform.integrations.manage')) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const clientId = field(formData, 'clientId');
  const slug = field(formData, 'slug');
  const lifetimeDays = Number(field(formData, 'lifetimeDays') || '90');

  const result = await issueIntegrationToken(db, {
    actor: viewer.actor,
    clientId,
    name: field(formData, 'name') || 'Integration token',
    lifetimeDays: Number.isFinite(lifetimeDays) ? lifetimeDays : undefined,
  });

  if (!result.ok) {
    const message =
      result.code === 'scope_widening' || result.code === 'invalid_scope'
        ? 'A token cannot carry a scope the principal does not hold.'
        : result.code === 'client_inactive'
          ? 'This principal is not active, so no token can be issued.'
          : 'The token could not be issued.';
    return { status: 'error', message };
  }

  revalidateIntegration(slug);
  return {
    status: 'success',
    message: `Token issued. Copy it now: it will not be shown again. Expires ${result.expiresAt.toISOString()}.`,
    // Shown once, in the success panel. Stored hashed, never retrievable again.
    draft: result.token,
    details: [
      'Give this value to A.E. through its secret manager. Do not put it in a URL, a log or a repository.',
    ],
  };
}

export async function revokeTokenAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canPlatform(viewer.actor.platformRole, 'platform.integrations.manage')) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const result = await revokeIntegrationToken(db, {
    actor: viewer.actor,
    tokenId: field(formData, 'tokenId'),
    reason: field(formData, 'reason') || 'Revoked from the integration console.',
  });

  revalidateIntegration(field(formData, 'slug'));
  return result.ok
    ? { status: 'success', message: 'Token revoked. It will fail on its next request.' }
    : { status: 'error', message: 'That token could not be revoked.' };
}

export async function clientLifecycleAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canPlatform(viewer.actor.platformRole, 'platform.integrations.manage')) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const clientId = field(formData, 'clientId');
  const slug = field(formData, 'slug');
  const intent = field(formData, 'intent');
  const reason = field(formData, 'reason') || 'Changed from the integration console.';

  const result =
    intent === 'suspend'
      ? await suspendIntegrationClient(db, { actor: viewer.actor, clientId, reason })
      : intent === 'resume'
        ? await resumeIntegrationClient(db, { actor: viewer.actor, clientId })
        : intent === 'revoke'
          ? await revokeIntegrationClient(db, { actor: viewer.actor, clientId, reason })
          : { ok: false as const, code: 'conflict' as const, message: 'Unknown action.' };

  revalidateIntegration(slug);
  return result.ok
    ? { status: 'success', message: `Integration ${intent}d.` }
    : {
        status: 'error',
        message: 'message' in result ? result.message : 'That change could not be applied.',
      };
}

export async function killSwitchAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canPlatform(viewer.actor.platformRole, 'platform.integrations.manage')) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const engaged = field(formData, 'engaged') === 'true';
  const result = await setKillSwitch(db, {
    actor: viewer.actor,
    engaged,
    reason: field(formData, 'reason'),
  });

  revalidateIntegration();
  return result.ok
    ? {
        status: 'success',
        message: engaged
          ? 'Kill switch engaged. Every integration request is now refused.'
          : 'Kill switch released. Principals still need a live token to connect.',
      }
    : { status: 'error', message: 'Record a reason of at least five characters.' };
}

export async function decideActionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canPlatform(viewer.actor.platformRole, 'platform.integrations.manage')) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const actionId = field(formData, 'actionId');
  const decision = field(formData, 'decision');
  const note = field(formData, 'note');

  const result =
    decision === 'approve'
      ? await approveProposedAction(db, { actor: viewer.actor, actionId, note })
      : decision === 'reject'
        ? await rejectProposedAction(db, { actor: viewer.actor, actionId, note })
        : { ok: false as const, code: 'conflict' as const, message: 'Unknown decision.' };

  revalidateIntegration();
  revalidatePath(`/admin/integrations/actions/${actionId}`);
  revalidatePath('/admin/opportunities');

  return result.ok
    ? { status: 'success', message: result.message }
    : { status: 'error', message: result.message };
}
