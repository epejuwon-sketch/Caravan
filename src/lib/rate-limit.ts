/**
 * Rate limiting core.
 *
 * The store is pluggable: `memory` is process-local and only safe for a single
 * instance; `postgres` shares counters atomically across instances. When the
 * configured store cannot be reached, sensitive callers fail closed rather than
 * silently becoming unlimited.
 */

export interface RateLimitEntry {
  readonly count: number;
  readonly resetAt: number;
}

export interface RateLimitStore {
  increment(key: string, windowMs: number, now: number): Promise<RateLimitEntry>;
  reset(key: string): Promise<void>;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, RateLimitEntry>();

  async increment(key: string, windowMs: number, now: number): Promise<RateLimitEntry> {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const entry: RateLimitEntry = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, entry);
      return entry;
    }
    const entry: RateLimitEntry = {
      count: existing.count + 1,
      resetAt: existing.resetAt,
    };
    this.buckets.set(key, entry);
    return entry;
  }

  async reset(key: string): Promise<void> {
    this.buckets.delete(key);
  }

  /** Removes expired buckets so a long-lived process does not grow unbounded. */
  prune(now: number): void {
    for (const [key, entry] of this.buckets) {
      if (entry.resetAt <= now) this.buckets.delete(key);
    }
  }
}

export class RateLimitStoreUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("The rate-limit store is unavailable.", { cause });
    this.name = "RateLimitStoreUnavailableError";
  }
}

export type RateLimitBackend = "memory" | "postgres";

export function configuredRateLimitBackend(): RateLimitBackend {
  return process.env.RATE_LIMIT_BACKEND === "postgres" ? "postgres" : "memory";
}

export function rateLimitFailMode(): "closed" | "open" {
  return process.env.RATE_LIMIT_FAIL_MODE === "open" ? "open" : "closed";
}

const memoryStore = new MemoryRateLimitStore();
let override: RateLimitStore | null = null;
let sharedStore: RateLimitStore | null = null;

/** Test seam: replaces the store for the current process. */
export function setRateLimitStore(store: RateLimitStore | null): void {
  override = store;
}

export function defaultRateLimitStore(): RateLimitStore {
  return override ?? memoryStore;
}

async function resolveStore(): Promise<RateLimitStore> {
  if (override) return override;
  if (configuredRateLimitBackend() === "memory") return memoryStore;
  if (sharedStore) return sharedStore;
  const { createPostgresRateLimitStore } =
    await import("@/modules/security/rate-limit-postgres");
  sharedStore = createPostgresRateLimitStore();
  return sharedStore;
}

export interface RateLimitOptions {
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
  readonly store?: RateLimitStore;
  readonly now?: number;
  /** Sensitive buckets must not degrade to unlimited when the store fails. */
  readonly failClosed?: boolean;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt: number;
  readonly retryAfterSeconds: number;
  readonly degraded?: boolean;
}

export async function checkRateLimit(
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const store = options.store ?? (await resolveStore());
  const now = options.now ?? Date.now();
  const failClosed = options.failClosed ?? true;

  let entry: RateLimitEntry;
  let degraded = false;
  try {
    entry = await store.increment(options.key, options.windowMs, now);
  } catch (error) {
    if (failClosed || rateLimitFailMode() === "closed") {
      throw new RateLimitStoreUnavailableError(error);
    }
    entry = await memoryStore.increment(options.key, options.windowMs, now);
    degraded = true;
  }

  const remaining = Math.max(0, options.limit - entry.count);
  return {
    allowed: entry.count <= options.limit,
    limit: options.limit,
    remaining,
    resetAt: entry.resetAt,
    retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    degraded,
  };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    "ratelimit-limit": String(result.limit),
    "ratelimit-remaining": String(result.remaining),
    "ratelimit-reset": String(Math.ceil(result.resetAt / 1000)),
    ...(result.allowed ? {} : { "retry-after": String(result.retryAfterSeconds) }),
  };
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6 = /^[0-9a-f:]{2,45}$/i;

function plausibleAddress(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 45) return null;
  return IPV4.test(trimmed) || IPV6.test(trimmed) ? trimmed : null;
}

/**
 * Client identity for anonymous endpoints. Never used for authentication.
 *
 * Forwarding headers are only read when `TRUST_PROXY_HEADERS=true`, because a
 * caller that can set them can otherwise mint a fresh bucket per request and
 * bypass every limit. Without a trusted proxy the key is constant, so all
 * anonymous callers share one stricter bucket instead of an unlimited one.
 */
export function clientKey(request: Request): string {
  if (process.env.TRUST_PROXY_HEADERS !== "true") return "untrusted-address";
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = plausibleAddress(forwarded.split(",")[0]);
    if (first) return first;
  }
  return plausibleAddress(request.headers.get("x-real-ip")) ?? "untrusted-address";
}
