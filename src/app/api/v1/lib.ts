import { AppError } from "@/lib/errors";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";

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
): Promise<void> {
  const result = await checkRateLimit({
    key: `${bucket}:${clientKey(request)}`,
    limit,
    windowMs: 60_000,
  });
  if (!result.allowed) {
    throw new AppError("Too many requests. Try again shortly.", {
      code: "RATE_LIMITED",
      details: { retryAfterSeconds: result.retryAfterSeconds },
    });
  }
}

export function requireQuery(url: URL, name: string): string {
  const value = url.searchParams.get(name);
  if (!value) {
    throw new AppError(`"${name}" is required.`, { code: "BAD_REQUEST" });
  }
  return value;
}
