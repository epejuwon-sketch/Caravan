import { NextResponse, type NextRequest } from 'next/server';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from '@/modules/identity/constants';
import { buildContentSecurityPolicy, createNonce, CSP_NONCE_HEADER } from '@/modules/security/csp';

/**
 * Next.js proxy (the middleware convention renamed in Next 16).
 *
 * Three jobs: (1) give browsers a CSRF cookie before any form renders,
 * (2) bounce obviously-anonymous visitors away from private areas, and
 * (3) issue a per-request Content Security Policy nonce.
 *
 * The proxy cannot reach the database, so this is a UX redirect, not an
 * authorisation decision. Every protected page re-checks the session on the
 * server before loading data.
 */
const PROTECTED_PREFIXES = ['/account', '/organisations', '/invitations', '/admin'];

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (isProtected(pathname) && !request.cookies.get(SESSION_COOKIE_NAME)) {
    const url = request.nextUrl.clone();
    url.pathname = '/sign-in';
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  const nonce = createNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    development: process.env.NODE_ENV === 'development',
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(CSP_NONCE_HEADER, nonce);
  // Next reads the nonce from this header and stamps it onto its own scripts.
  requestHeaders.set('content-security-policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);

  if (!request.cookies.get(CSRF_COOKIE_NAME)) {
    response.cookies.set(CSRF_COOKIE_NAME, randomToken(), {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|js|map|txt|xml|woff2?)$).*)',
  ],
};
