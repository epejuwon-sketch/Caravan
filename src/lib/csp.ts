export interface CspOptions {
  readonly nonce: string;
  readonly isDev: boolean;
}

/**
 * Content Security Policy for the application shell.
 *
 * Next.js reads the nonce from the request CSP header and applies it to the
 * framework's own scripts, so 'strict-dynamic' can be used without weakening
 * script-src with 'unsafe-inline'.
 */
export function buildContentSecurityPolicy(options: CspOptions): string {
  const { nonce, isDev } = options;

  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDev ? ["'unsafe-eval'"] : []),
  ];

  const connectSrc = ["'self'", ...(isDev ? ["ws:", "wss:"] : [])];

  const directives: string[] = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSrc.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ];

  return directives.join("; ");
}

export function buildSecurityHeaders(options: {
  isDev: boolean;
}): Record<string, string> {
  return {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy":
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    ...(options.isDev
      ? {}
      : {
          "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
        }),
  };
}
