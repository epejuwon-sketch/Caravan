'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  changePassword,
  changePlatformRole,
  deactivateAccount,
  registerUser,
  requestPasswordReset,
  resendEmailVerification,
  signIn,
  updateProfile,
  verifyEmailToken,
} from '@/modules/identity/auth-service';
import { completePasswordReset } from '@/modules/identity/auth-service';
import { clearSessionCookie, readSessionToken, setSessionCookie } from '@/modules/identity/cookies';
import { safeRedirectPath } from '@/modules/identity/constants';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import {
  createSession,
  listActiveSessions,
  resolveSession,
  revokeAllSessions,
  revokeSession,
} from '@/modules/identity/session-service';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

export async function registerAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await registerUser(db, {
    email: field(formData, 'email'),
    displayName: field(formData, 'displayName'),
    password: field(formData, 'password'),
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
  }

  const session = await createSession(db, {
    userId: result.userId,
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
  });
  await setSessionCookie(session.token, session.record.expiresAt);

  redirect('/account?welcome=1');
}

export async function signInAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await signIn(db, {
    email: field(formData, 'email'),
    password: field(formData, 'password'),
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message };
  }

  await setSessionCookie(result.sessionToken, result.sessionExpiresAt);
  redirect(safeRedirectPath(formData.get('next')));
}

export async function signOutAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) {
    redirect('/');
  }

  const db = tryGetDb();
  if (db) {
    const token = await readSessionToken();
    const resolution = await resolveSession(db, token);
    if (resolution.status === 'active') {
      await revokeSession(db, resolution.context.session.id, 'sign_out');
    }
  }

  await clearSessionCookie();
  redirect('/?signedOut=1');
}

export async function requestPasswordResetAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await requestPasswordReset(db, {
    email: field(formData, 'email'),
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message };
  }

  return {
    status: 'success',
    message:
      result.delivery.provider === 'outbox'
        ? `${result.message} The reset link is in the development outbox, not your inbox.`
        : result.message,
    notice: result.delivery.delivered ? undefined : result.delivery.reason,
  };
}

export async function resetPasswordAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await completePasswordReset(db, {
    token: field(formData, 'token'),
    password: field(formData, 'password'),
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
  }

  redirect('/sign-in?reset=1');
}

export async function verifyEmailAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await verifyEmailToken(db, {
    token: field(formData, 'token'),
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message };
  }

  return {
    status: 'success',
    message: result.alreadyVerified
      ? 'This email address was already confirmed.'
      : 'Email address confirmed. Thank you.',
  };
}

export async function resendVerificationAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await resendEmailVerification(db, {
    userId: viewer.user.id,
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message };
  }
  if (result.alreadyVerified) {
    return { status: 'success', message: 'Your email address is already confirmed.' };
  }

  return {
    status: 'success',
    message:
      result.delivery.provider === 'outbox'
        ? 'Confirmation link stored in the development outbox; no email was sent.'
        : result.delivery.delivered
          ? 'A confirmation email is on its way.'
          : 'A confirmation link was created, but no email was sent.',
    notice: result.delivery.delivered ? undefined : result.delivery.reason,
  };
}

export async function updateProfileAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const result = await updateProfile(db, {
    userId: viewer.user.id,
    displayName: field(formData, 'displayName'),
  });

  if (!result.ok) {
    return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
  }

  revalidatePath('/account');
  return { status: 'success', message: 'Profile updated.' };
}

export async function changePasswordAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await changePassword(db, {
    userId: viewer.user.id,
    currentPassword: field(formData, 'currentPassword'),
    newPassword: field(formData, 'newPassword'),
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
  }

  const session = await resolveSession(db, result.sessionToken);
  if (session.status === 'active') {
    await setSessionCookie(result.sessionToken, session.context.session.expiresAt);
  }

  revalidatePath('/account/security');
  return {
    status: 'success',
    message: 'Password changed. Every other session was signed out.',
  };
}

export async function deactivateAccountAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();
  const result = await deactivateAccount(db, {
    userId: viewer.user.id,
    password: field(formData, 'password'),
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
  }

  await clearSessionCookie();
  redirect('/?deactivated=1');
}

export async function revokeSessionAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) {
    redirect('/account/security');
  }

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) {
    redirect('/account/security');
  }

  const sessionId = field(formData, 'sessionId');
  const owned = await listActiveSessions(db, viewer.user.id);
  const target = owned.find((session) => session.id === sessionId);

  if (!target) {
    redirect('/account/security');
  }

  await revokeSession(db, target.id, 'sign_out');

  if (target.isCurrent) {
    await clearSessionCookie();
    redirect('/sign-in');
  }

  revalidatePath('/account/security');
  redirect('/account/security?revoked=1');
}

export async function revokeAllSessionsAction(formData: FormData): Promise<void> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) {
    redirect('/account/security');
  }

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) {
    redirect('/account/security');
  }

  await revokeAllSessions(db, viewer.user.id, 'sign_out_all');
  await clearSessionCookie();
  redirect('/sign-in?signedOutAll=1');
}

export async function changePlatformRoleAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const role = field(formData, 'role');
  if (role !== 'member' && role !== 'reviewer' && role !== 'admin') {
    return { status: 'error', message: 'Choose a valid role.' };
  }

  const meta = await getRequestMeta();
  const result = await changePlatformRole(db, {
    actor: viewer.actor,
    userId: field(formData, 'userId'),
    role,
    ipHash: meta.ipHash,
  });

  if (!result.ok) {
    return { status: 'error', message: result.message };
  }

  revalidatePath('/admin/roles');
  return { status: 'success', message: 'Platform role updated.' };
}
