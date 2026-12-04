import { AppError } from "@/lib/errors";
import {
  checkRateLimit,
  clientKey,
  RateLimitStoreUnavailableError,
} from "@/lib/rate-limit";
import {
  bucketIsSensitive,
  isRateLimitPolicy,
  RATE_LIMIT_POLICIES,
} from "@/modules/security/policies";

/**
 * Shared request helpers for the v1 API.
 *
 * Every v1 handler resolves a request id, applies a per-client rate limit and
 * converts thrown errors with `jsonError`, so no route leaks a stack trace or
 * an unexpected shape.
 */
export async function enforceRateLimit(
  request: Request,
  bucket: string,
  limit: number,
  options: { readonly identity?: string } = {},
): Promise<void> {
  const policy = isRateLimitPolicy(bucket) ? RATE_LIMIT_POLICIES[bucket] : null;
  const caller = options.identity ?? clientKey(request);

  try {
    const result = await checkRateLimit({
      key: `${bucket}:${caller}`,
      limit: policy?.limit ?? limit,
      windowMs: policy?.windowMs ?? 60_000,
      failClosed: policy?.failClosed ?? bucketIsSensitive(bucket),
    });
    if (!result.allowed) {
      throw new AppError("Too many requests. Try again shortly.", {
        code: "RATE_LIMITED",
        details: { retryAfterSeconds: result.retryAfterSeconds },
      });
    }
  } catch (error) {
    if (error instanceof RateLimitStoreUnavailableError) {
      throw new AppError(
        "Request protection is unavailable, so the request was refused.",
        { code: "DATABASE_UNAVAILABLE", details: { retryAfterSeconds: 30 } },
      );
    }
    throw error;
  }
}

export function requireQuery(url: URL, name: string): string {
  const value = url.searchParams.get(name);
  if (!value) {
    throw new AppError(`"${name}" is required.`, { code: "BAD_REQUEST" });
  }
  return value;
}
