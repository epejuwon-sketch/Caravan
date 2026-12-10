import { createHash } from 'node:crypto';

/**
 * Client IP handling. Raw addresses are never stored or logged: audit rows and
 * sessions keep a salted hash, which is enough for abuse correlation without
 * retaining personal data.
 */
export function getClientIp(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip')?.trim();
  return realIp || null;
}

export function hashIp(
  ip: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!ip) return null;
  const salt = env.IP_HASH_SALT ?? '';
  return createHash('sha256').update(`${salt}:${ip}`, 'utf8').digest('hex');
}

/** Convenience for server code that already has a Headers object. */
export function hashRequestIp(
  headers: Headers,
  env: Record<string, string | undefined> = process.env,
): string | null {
  return hashIp(getClientIp(headers), env);
}
