import { createHash } from 'node:crypto';

/**
 * Client IP handling. Raw addresses are never stored or logged: audit rows and
 * sessions keep a salted hash, which is enough for abuse correlation without
 * retaining personal data.
 *
 * `X-Forwarded-For` is written left-to-right by each proxy, so only the entries
 * appended by our own infrastructure can be trusted. A client may send its own
 * header, and that value lands on the left; reading the first entry (as a naive
 * implementation does) lets anyone choose their rate-limit bucket. We therefore
 * count trusted proxies from the right and ignore everything to the left of the
 * last trusted hop. `TRUSTED_PROXY_HOPS` defaults to 1 (one reverse proxy).
 * Set it to 0 when the app is exposed directly.
 */
export const DEFAULT_TRUSTED_PROXY_HOPS = 1;

export function trustedProxyHops(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw) return DEFAULT_TRUSTED_PROXY_HOPS;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 10
    ? parsed
    : DEFAULT_TRUSTED_PROXY_HOPS;
}

export function getClientIp(
  headers: Headers,
  options: { trustedHops?: number } = {},
): string | null {
  const hops = options.trustedHops ?? trustedProxyHops();

  if (hops > 0) {
    const forwarded = headers.get('x-forwarded-for');
    if (forwarded) {
      const chain = forwarded
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      // The rightmost `hops` entries were appended by our own proxies; the
      // leftmost of those is the address the first trusted proxy observed.
      const index = chain.length - hops;
      if (index >= 0) return chain[index] ?? null;
    }

    const realIp = headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
  }

  return null;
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
  return hashIp(getClientIp(headers, { trustedHops: trustedProxyHops(env) }), env);
}
