'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import {
  getRequestMeta,
  loadViewer,
  requireViewer,
  type ActionResult,
} from '@/modules/identity/current-user';
import { answerQuestion } from '@/modules/auriela/chat';
import { deleteConversation } from '@/modules/auriela/conversations';
import type { AurielaAnswer } from '@/modules/auriela/contract';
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

/**
 * The floating panel's turn. Same pipeline as the page: rate limit, allowance
 * reservation, retrieval, provider call and persistence all live in
 * `answerQuestion`. The difference is only the return shape — the panel stays on
 * the page it was opened from, so this cannot redirect.
 */
export type AurielaInlineState = {
  status: 'idle' | 'answered' | 'error';
  message?: string;
  details?: string[];
  conversationId?: string;
  question?: string;
  answer?: AurielaAnswer;
  answeredAt?: string;
  /** The allowance this turn was charged against; `limit` is null when uncapped. */
  usage?: { used: number; limit: number | null };
  /** The plan that would raise the allowance, when a limit stopped the turn. */
  upgradeTo?: string | null;
};

export async function askAurielaInlineAction(
  _previous: AurielaInlineState,
  formData: FormData,
): Promise<AurielaInlineState> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return { status: 'error', message: csrfError.message };

  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return { status: 'error', message: DATABASE_UNAVAILABLE_RESULT.message };
  }
  if (viewer.status !== 'authenticated') {
    return {
      status: 'error',
      message:
        'Sign in to ask AURIELA. Searching the verified catalogue is free without an account.',
    };
  }

  const db = tryGetDb();
  if (!db) return { status: 'error', message: DATABASE_UNAVAILABLE_RESULT.message };

  const question = field(formData, 'question');
  const conversationId = field(formData, 'conversationId') || null;
  const meta = await getRequestMeta();

  try {
    const outcome = await answerQuestion({
      db,
      actor: viewer.context.actor,
      question,
      conversationId,
      ipHash: meta.ipHash,
    });

    if (!outcome.ok) {
      return {
        status: 'error',
        message: outcome.message,
        conversationId: outcome.conversationId,
        usage: outcome.usage,
        upgradeTo: outcome.upgradeTo ?? null,
        details:
          outcome.code === 'plan_limit_reached'
            ? ['Your allowance resets at the start of your next billing period.']
            : outcome.code === 'provider_not_configured' ||
                outcome.code === 'provider_unsupported' ||
                outcome.code === 'credential_missing'
              ? ['The verified catalogue is still available to search without AURIELA.']
              : undefined,
      };
    }

    revalidatePath('/auriela');
    revalidatePath(`/auriela/${outcome.conversationId}`);

    return {
      status: 'answered',
      conversationId: outcome.conversationId,
      question: question.trim(),
      answer: outcome.message.answer ?? undefined,
      answeredAt: outcome.message.createdAt.toISOString(),
      usage: outcome.allowance,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) {
      return { status: 'error', message: 'You do not have permission to do that.' };
    }
    throw error;
  }
}
