/**
 * Cookie and form-field names shared by middleware, server components and
 * actions. This module imports nothing, so the edge middleware can use it.
 */
export const SESSION_COOKIE_NAME = '__caravan_session';
export const CSRF_COOKIE_NAME = '__caravan_csrf';
export const CSRF_FIELD_NAME = 'csrfToken';

/** Only internal paths are accepted as post-sign-in destinations. */
export function safeRedirectPath(value: unknown, fallback = '/account'): string {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}
