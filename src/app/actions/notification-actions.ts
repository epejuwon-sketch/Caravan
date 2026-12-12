'use server';

import { revalidatePath } from 'next/cache';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { markAllNotificationsRead, markNotificationRead } from '@/modules/notifications/in-app';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

export async function markNotificationReadAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const notificationId = field(formData, 'notificationId');
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const context = await requireViewer();
  await getRequestMeta();
  const found = await markNotificationRead(db, { actor: context.actor, notificationId });

  if (!found) {
    return { status: 'error', message: 'That notification is not yours.' };
  }

  revalidatePath('/notifications');
  return { status: 'success', message: 'Marked as read.' };
}

export async function markAllNotificationsReadAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const context = await requireViewer();
  const count = await markAllNotificationsRead(db, { actor: context.actor });

  revalidatePath('/notifications');
  return {
    status: 'success',
    message: count === 0 ? 'Nothing was unread.' : `${count} notification(s) marked as read.`,
  };
}
