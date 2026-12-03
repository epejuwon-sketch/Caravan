import "server-only";

import { getBooleanEnv } from "@/modules/config/env";

/**
 * Client address derivation.
 *
 * Forwarding headers are attacker-controlled unless a trusted proxy sets them,
 * so they are ignored unless TRUST_PROXY_HEADERS=true is configured for a
 * deployment that terminates TLS in front of the application. Without a
 * trusted address, per-IP limits degrade to a shared bucket, which is safe but
 * less precise.
 */
const ADDRESS_PATTERN = /^[0-9a-fA-F:.]{2,45}$/;

export function clientIpFromHeaders(
  headers: Headers | undefined | null,
): string | undefined {
  if (!headers) return undefined;
  if (!getBooleanEnv("TRUST_PROXY_HEADERS", false)) return undefined;

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && ADDRESS_PATTERN.test(first)) return first;
  }
  const real = headers.get("x-real-ip")?.trim();
  if (real && ADDRESS_PATTERN.test(real)) return real;
  return undefined;
}

export function clientIp(request: Request | undefined | null): string | undefined {
  return request ? clientIpFromHeaders(request.headers) : undefined;
}
