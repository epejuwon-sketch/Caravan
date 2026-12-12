/**
 * Content Security Policy.
 *
 * The policy is built per request with a fresh nonce and set by `src/proxy.ts`
 * on both the request (so Next can stamp its own script tags) and the response.
 * `script-src` therefore no longer needs `'unsafe-inline'`, which is the whole
 * point: an injected inline script has no nonce and cannot run.
 *
 * Styles keep `'unsafe-inline'`: Tailwind ships a stylesheet, but a handful of
 * components set `style={{…}}` attributes, and style injection is not a script
 * execution primitive.
 */
export const CSP_NONCE_HEADER = 'x-nonce';

export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function buildContentSecurityPolicy(input: { nonce: string; development: boolean }): string {
  const scriptSources = input.development
    ? // The dev server compiles modules in the browser with eval and injects
      // styles at runtime; a nonce-only policy would break hot reload.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : `script-src 'self' 'nonce-${input.nonce}' 'strict-dynamic'`;

  const directives = [
    "default-src 'self'",
    scriptSources,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  if (!input.development) directives.push('upgrade-insecure-requests');

  return directives.join('; ');
}
