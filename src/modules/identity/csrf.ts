import { constantTimeEquals, generateOpaqueToken } from './tokens';

/**
 * Double-submit CSRF protection. Every state-changing form carries a token that
 * must match the cookie of the same request. Next.js additionally validates the
 * Origin header on Server Actions; this layer keeps working for route handlers
 * and makes the check explicit rather than implicit.
 */
export { CSRF_COOKIE_NAME, CSRF_FIELD_NAME } from './constants';

export class CsrfError extends Error {
  constructor() {
    super('This form expired. Reload the page and try again.');
    this.name = 'CsrfError';
  }
}

export function generateCsrfToken(): string {
  return generateOpaqueToken(32);
}

export function assertCsrfToken(submitted: unknown, cookie: string | null | undefined): void {
  if (typeof submitted !== 'string' || !cookie || !constantTimeEquals(submitted, cookie)) {
    throw new CsrfError();
  }
}

/** Origin/Host check for handlers that are not Server Actions. */
export function isSameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) {
    return false;
  }
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
