import { randomUUID } from 'node:crypto';

/**
 * Request parsing for the integration API. Bodies are read as text with a hard
 * byte limit before JSON is parsed, so a huge or malformed payload is refused
 * without allocating a tree.
 */
export const LIMITS = {
  maxBodyBytes: 64 * 1024,
  maxUrlLength: 2_048,
  maxHeaderValueLength: 512,
  timestampSkewMs: 5 * 60 * 1000,
  nonceMinLength: 16,
  nonceMaxLength: 128,
  idempotencyKeyMinLength: 8,
  idempotencyKeyMaxLength: 128,
} as const;

export type BodyResult =
  | { ok: true; value: unknown }
  | { ok: false; code: 'unsupported_media_type' | 'payload_too_large' | 'invalid_request' };

export function requestIdFrom(headers: Headers): string {
  const supplied = headers.get('x-caravan-request-id')?.trim();
  if (supplied && /^[A-Za-z0-9._:-]{8,128}$/.test(supplied)) return supplied;
  return randomUUID();
}

export async function readJsonBody(request: Request): Promise<BodyResult> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return { ok: false, code: 'unsupported_media_type' };
  }

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > LIMITS.maxBodyBytes) {
    return { ok: false, code: 'payload_too_large' };
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, code: 'invalid_request' };
  }

  // Byte length, not character count: a multi-byte payload must not slip past.
  if (Buffer.byteLength(text, 'utf8') > LIMITS.maxBodyBytes) {
    return { ok: false, code: 'payload_too_large' };
  }
  if (text.trim().length === 0) {
    return { ok: false, code: 'invalid_request' };
  }

  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, code: 'invalid_request' };
  }
}

export type TimestampResult = { ok: true; at: Date } | { ok: false };

/** Accepts ISO-8601 or epoch seconds/milliseconds, and rejects a clock outside the skew. */
export function parseRequestTimestamp(value: string | null, now: Date): TimestampResult {
  if (!value) return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 40) return { ok: false };

  let at: Date;
  if (/^\d+$/.test(trimmed)) {
    const numeric = Number(trimmed);
    at = new Date(trimmed.length >= 13 ? numeric : numeric * 1000);
  } else {
    at = new Date(trimmed);
  }

  if (Number.isNaN(at.getTime())) return { ok: false };
  if (Math.abs(now.getTime() - at.getTime()) > LIMITS.timestampSkewMs) return { ok: false };
  return { ok: true, at };
}

export function isValidNonce(value: string | null): value is string {
  if (!value) return false;
  return (
    value.length >= LIMITS.nonceMinLength &&
    value.length <= LIMITS.nonceMaxLength &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

export function isValidIdempotencyKey(value: string | null): value is string {
  if (!value) return false;
  return (
    value.length >= LIMITS.idempotencyKeyMinLength &&
    value.length <= LIMITS.idempotencyKeyMaxLength &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}
