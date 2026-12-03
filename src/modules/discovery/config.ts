import "server-only";

import { getBooleanEnv, getEnv, getIntegerEnv } from "@/modules/config/env";

/**
 * Discovery limits. Every value is clamped so a misconfigured environment
 * cannot turn a polite fetcher into an unbounded crawler or a memory sink.
 */
export interface DiscoveryLimits {
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly maxRedirects: number;
  readonly maxRetries: number;
  readonly backoffBaseMs: number;
  readonly maxListingItems: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function discoveryLimits(): DiscoveryLimits {
  return {
    maxBytes: clamp(getIntegerEnv("DISCOVERY_MAX_BYTES", 2_000_000), 64_000, 10_000_000),
    timeoutMs: clamp(getIntegerEnv("DISCOVERY_TIMEOUT_MS", 10_000), 1_000, 60_000),
    maxRedirects: clamp(getIntegerEnv("DISCOVERY_MAX_REDIRECTS", 3), 0, 5),
    maxRetries: 2,
    backoffBaseMs: 250,
    maxListingItems: 200,
  };
}

export function discoveryEnabled(): boolean {
  return getBooleanEnv("DISCOVERY_ENABLED", false);
}

/**
 * Outbound retrieval is off unless an operator turns it on. Tests and local
 * runs therefore never reach the public internet by accident.
 */
export function discoveryNetworkAllowed(): boolean {
  return getBooleanEnv("DISCOVERY_ALLOW_NETWORK", false);
}

export function discoveryUserAgent(): string {
  const base = getEnv("DISCOVERY_USER_AGENT") ?? "CaravanDiscovery/0.1";
  const contact = getEnv("DISCOVERY_CONTACT_URL");
  return contact ? `${base} (+${contact})` : base;
}
