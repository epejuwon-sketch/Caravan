/**
 * Rate limiting integration point.
 *
 * The in-memory store is process-local and intended for development and single
 * instance deployments. A shared store (Redis) must replace it before running
 * more than one instance; the interface is deliberately small so that swap
 * does not touch call sites.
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

export interface RateLimitOptions {
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
  readonly store?: RateLimitStore;
  readonly now?: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt: number;
  readonly retryAfterSeconds: number;
}

export const defaultRateLimitStore = new MemoryRateLimitStore();

export async function checkRateLimit(
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const store = options.store ?? defaultRateLimitStore;
  const now = options.now ?? Date.now();
  const entry = await store.increment(options.key, options.windowMs, now);
  const remaining = Math.max(0, options.limit - entry.count);

  return {
    allowed: entry.count <= options.limit,
    limit: options.limit,
    remaining,
    resetAt: entry.resetAt,
    retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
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

/** Best-effort client identity for anonymous endpoints. Never used for auth. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip") ?? "unknown";
}
