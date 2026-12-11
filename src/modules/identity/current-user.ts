import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { DatabaseNotConfiguredError, getDb } from '@/server/db/client';
import type { AppDatabase } from '@/server/db/types';
import { readCsrfToken, readSessionToken } from './cookies';
import { hashRequestIp } from './ip';
import { resolveSession } from './session-service';
import type { SessionContext } from './session';

export type Viewer =
  | { status: 'authenticated'; context: SessionContext }
  | { status: 'anonymous' }
  | { status: 'unconfigured' };

export type RequestMeta = {
  ipHash: string | null;
  userAgent: string | null;
};

export async function getRequestMeta(): Promise<RequestMeta> {
  const requestHeaders = await headers();
  return {
    ipHash: hashRequestIp(requestHeaders),
    userAgent: requestHeaders.get('user-agent'),
  };
}

/** Resolves the current viewer from the session cookie. Never trusts the cookie alone. */
export async function loadViewer(): Promise<Viewer> {
  let db: AppDatabase;
  try {
    db = getDb();
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { status: 'unconfigured' };
    }
    throw error;
  }

  const token = await readSessionToken();
  if (!token) {
    return { status: 'anonymous' };
  }

  const resolution = await resolveSession(db, token);
  if (resolution.status !== 'active') {
    return { status: 'anonymous' };
  }

  return { status: 'authenticated', context: resolution.context };
}

/** Server-side gate for pages and actions. */
export async function requireViewer(): Promise<SessionContext> {
  const viewer = await loadViewer();
  if (viewer.status === 'authenticated') {
    return viewer.context;
  }
  redirect('/sign-in');
}

export async function getCsrfToken(): Promise<string> {
  return (await readCsrfToken()) ?? '';
}

export type ActionResult = {
  status: 'idle' | 'error' | 'success';
  message?: string;
  fieldErrors?: Record<string, string[]>;
  notice?: string;
  /** Supporting lines, such as publication blockers. */
  details?: string[];
  /** A generated draft the user must review. Never applied automatically. */
  draft?: string;
};

export const IDLE_RESULT: ActionResult = { status: 'idle' };
