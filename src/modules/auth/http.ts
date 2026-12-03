import "server-only";

import { AppError } from "@/lib/errors";
import {
  checkRateLimit,
  clientKey,
  rateLimitHeaders,
  type RateLimitResult,
} from "@/lib/rate-limit";

import { clientIp } from "./request-context";

export const AUTH_BODY_LIMIT_BYTES = 8 * 1024;

export function assertJsonRequest(request: Request): void {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new AppError("Submit this form as JSON.", { code: "BAD_REQUEST" });
  }
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    throw new AppError("Cross-origin submissions are not accepted.", {
      code: "FORBIDDEN",
    });
  }
  if (host !== request.headers.get("host")) {
    throw new AppError("Cross-origin submissions are not accepted.", {
      code: "FORBIDDEN",
    });
  }
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > AUTH_BODY_LIMIT_BYTES) {
    throw new AppError("The request is too large.", { code: "BAD_REQUEST", status: 413 });
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("The request body is not valid JSON.", { code: "BAD_REQUEST" });
  }
}

export interface RateLimitRule {
  readonly name: string;
  readonly limit: number;
  readonly windowMs: number;
  /** Ceiling across every caller, so rotating addresses cannot bypass the limit. */
  readonly globalLimit?: number;
}

/**
 * Applies a per-caller limit and an optional global ceiling.
 *
 * The forwarding header is only a bucket label here, never an identity or an
 * authorisation signal. When no proxy is trusted every anonymous caller shares
 * one bucket, which is why the global ceiling exists.
 */
export async function enforceRateLimit(
  request: Request,
  rule: RateLimitRule,
): Promise<RateLimitResult> {
  const caller = clientIp(request) ?? clientKey(request);
  const perCaller = await checkRateLimit({
    key: `auth:${rule.name}:${caller}`,
    limit: rule.limit,
    windowMs: rule.windowMs,
  });
  if (!perCaller.allowed) return perCaller;

  if (rule.globalLimit) {
    const global = await checkRateLimit({
      key: `auth:${rule.name}:global`,
      limit: rule.globalLimit,
      windowMs: rule.windowMs,
    });
    if (!global.allowed) return global;
  }
  return perCaller;
}

export function rateLimitError(result: RateLimitResult): AppError {
  return new AppError("Too many attempts. Try again later.", {
    code: "RATE_LIMITED",
    details: { retryAfterSeconds: result.retryAfterSeconds },
  });
}

export { rateLimitHeaders };
