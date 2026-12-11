'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { answerQuestion } from '@/modules/auriela/chat';
import { deleteConversation } from '@/modules/auriela/conversations';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

export async function sendAurielaMessageAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const conversationId = field(formData, 'conversationId') || null;
  const organisationId = field(formData, 'organisationId') || null;
  const question = field(formData, 'question');
  const meta = await getRequestMeta();

  try {
    const outcome = await answerQuestion({
      db,
      actor: viewer.actor,
      question,
      conversationId,
      organisationId,
      ipHash: meta.ipHash,
    });

    if (!outcome.ok) {
      return {
        status: 'error',
        message: outcome.message,
        details:
          outcome.code === 'plan_limit_reached'
            ? [
                'The verified opportunity catalogue is still available to search.',
                'Your allowance resets at the start of your next billing period.',
                'Compare plans to raise the monthly figure.',
              ]
            : outcome.code === 'provider_not_configured' ||
                outcome.code === 'provider_unsupported' ||
                outcome.code === 'credential_missing'
              ? ['The verified opportunity catalogue is still available to search.']
              : outcome.code === 'not_found'
                ? ['Start a new conversation and ask again.']
                : undefined,
      };
    }

    revalidatePath('/auriela');
    revalidatePath(`/auriela/${outcome.conversationId}`);
    redirect(`/auriela/${outcome.conversationId}`);
  } catch (error) {
    if (error instanceof AuthorisationError) {
      return { status: 'error', message: 'You do not have permission to do that.' };
    }
    throw error;
  }
}

export async function deleteAurielaConversationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const conversationId = field(formData, 'conversationId');
  const meta = await getRequestMeta();

  try {
    const result = await deleteConversation(db, {
      actor: viewer.actor,
      conversationId,
      ipHash: meta.ipHash,
    });

    if (!result.ok) {
      return { status: 'error', message: result.message };
    }

    revalidatePath('/auriela');
    redirect('/auriela?deleted=1');
  } catch (error) {
    if (error instanceof AuthorisationError) {
      return { status: 'error', message: 'You do not have permission to do that.' };
    }
    throw error;
  }
}
