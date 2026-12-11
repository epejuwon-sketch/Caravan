import { NextResponse } from 'next/server';

/**
 * The external error surface. Every refusal answers with the same envelope and a
 * message that says what the caller must do, never which internal check failed.
 * The precise reason goes to the audit trail, where only staff can read it.
 */
export type IntegrationErrorCode =
  | 'unauthorized'
  | 'token_revoked'
  | 'token_expired'
  | 'principal_suspended'
  | 'principal_revoked'
  | 'integration_suspended'
  | 'stale_request'
  | 'replayed_request'
  | 'insufficient_scope'
  | 'unknown_capability'
  | 'capability_disabled'
  | 'rate_limited'
  | 'invalid_request'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'idempotency_conflict'
  | 'not_found'
  | 'conflict'
  | 'forbidden'
  | 'unavailable';

const STATUS: Record<IntegrationErrorCode, number> = {
  unauthorized: 401,
  token_revoked: 401,
  token_expired: 401,
  principal_suspended: 403,
  principal_revoked: 403,
  integration_suspended: 503,
  stale_request: 401,
  replayed_request: 409,
  insufficient_scope: 403,
  unknown_capability: 404,
  capability_disabled: 403,
  rate_limited: 429,
  invalid_request: 400,
  payload_too_large: 413,
  unsupported_media_type: 415,
  idempotency_conflict: 409,
  not_found: 404,
  conflict: 409,
  forbidden: 403,
  unavailable: 503,
};

const MESSAGE: Record<IntegrationErrorCode, string> = {
  unauthorized: 'Provide a valid integration token in the Authorization header.',
  token_revoked: 'This token has been revoked.',
  token_expired: 'This token has expired.',
  principal_suspended: 'This integration principal is suspended.',
  principal_revoked: 'This integration principal is revoked.',
  integration_suspended: 'Integration access is temporarily disabled.',
  stale_request:
    'Send X-Caravan-Timestamp with the current time and X-Caravan-Nonce unique to this request.',
  replayed_request: 'This request has already been received. Use a new nonce.',
  insufficient_scope: 'This token does not carry the scope this capability requires.',
  unknown_capability: 'No such capability exists.',
  capability_disabled: 'This capability is not available.',
  rate_limited: 'Too many requests. Retry after the interval in Retry-After.',
  invalid_request: 'The request body is not valid for this capability.',
  payload_too_large: 'The request body is larger than this endpoint accepts.',
  unsupported_media_type: 'Send the body as application/json.',
  idempotency_conflict: 'This Idempotency-Key was already used for a different request.',
  not_found: 'The requested record does not exist.',
  conflict: 'The request conflicts with the current state of the record.',
  forbidden: 'This integration is not permitted to perform that operation.',
  unavailable: 'A required service is unavailable. Try again later.',
};

export const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-site',
};

export function integrationError(
  code: IntegrationErrorCode,
  requestId: string,
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(
    { error: { code, message: MESSAGE[code], requestId } },
    { status: STATUS[code], headers: { ...SECURITY_HEADERS, ...extraHeaders } },
  );
}

export function statusForErrorCode(code: IntegrationErrorCode): number {
  return STATUS[code];
}

export function messageForErrorCode(code: IntegrationErrorCode): string {
  return MESSAGE[code];
}

export function integrationJson(
  body: unknown,
  requestId: string,
  init: { status?: number; headers?: Record<string, string> } = {},
): NextResponse {
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers: {
      ...SECURITY_HEADERS,
      'X-Caravan-Request-Id': requestId,
      ...(init.headers ?? {}),
    },
  });
}

const FALLBACK_MESSAGE = 'The request could not be accepted.';

/**
 * Forces a handler's refusal into the documented envelope. Handlers are free to
 * describe *why* they refused, but the shape a caller parses must not vary.
 */
export function errorEnvelope(
  body: unknown,
  requestId: string,
  status: number,
): { error: Record<string, unknown> } {
  const source = (body ?? {}) as Record<string, unknown>;

  const nested = source.error;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const inner = nested as Record<string, unknown>;
    if (typeof inner.code === 'string') {
      return { error: { ...inner, requestId: inner.requestId ?? requestId } };
    }
  }

  const code = typeof nested === 'string' ? nested : `http_${status}`;
  const message =
    typeof source.message === 'string'
      ? source.message
      : (MESSAGE[code as IntegrationErrorCode] ?? FALLBACK_MESSAGE);

  const { error: _error, message: _message, ...details } = source;

  return {
    error: {
      code,
      message,
      requestId,
      ...(Object.keys(details).length > 0 ? { details } : {}),
    },
  };
}
