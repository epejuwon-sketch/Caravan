import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Opaque bearer tokens (session ids, verification links, reset links,
 * invitations). Only the SHA-256 digest is persisted, so a database read cannot
 * be replayed as a credential.
 */
export const SESSION_TOKEN_BYTES = 32;
export const LINK_TOKEN_BYTES = 32;

export function generateOpaqueToken(bytes: number = SESSION_TOKEN_BYTES): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison for equal-length secrets such as CSRF tokens. */
export function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length || left.length === 0) {
    return false;
  }
  return timingSafeEqual(left, right);
}

/** Truncates attacker-controlled user agents before they reach the database. */
export function truncateUserAgent(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  return userAgent.trim().slice(0, 300) || null;
}
