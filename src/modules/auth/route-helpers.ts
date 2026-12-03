import "server-only";

import type { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";

import {
  assertJsonRequest,
  assertSameOrigin,
  enforceRateLimit,
  rateLimitError,
  rateLimitHeaders,
  readJsonBody,
  type RateLimitRule,
} from "./http";
import { clientIp } from "./request-context";
import type { AuthRequestContext } from "./service";
import { fieldErrorsOf } from "./validation";

export interface JsonAuthRouteOptions<S extends z.ZodType> {
  readonly request: Request;
  readonly rateLimit: RateLimitRule;
  readonly schema: S;
  readonly invalidMessage?: string;
  readonly action: (
    input: z.output<S>,
    context: AuthRequestContext,
  ) => Promise<{ readonly status: number; readonly data: unknown }>;
}

/**
 * Shared envelope for unauthenticated JSON auth endpoints: same-origin check,
 * body limit, rate limiting, schema validation and error mapping in one place,
 * so no route can forget one of them.
 */
export async function handleJsonAuthRoute<S extends z.ZodType>(
  options: JsonAuthRouteOptions<S>,
): Promise<Response> {
  const { request } = options;
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);

    const limit = await enforceRateLimit(request, options.rateLimit);
    const headers = rateLimitHeaders(limit);
    if (!limit.allowed) return jsonError(rateLimitError(limit), requestId, { headers });

    const parsed = options.schema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return jsonError(
        new AppError(
          options.invalidMessage ?? "Check the highlighted fields and try again.",
          {
            code: "BAD_REQUEST",
            details: { fields: fieldErrorsOf(parsed.error) },
          },
        ),
        requestId,
        { headers },
      );
    }

    const context: AuthRequestContext = {
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent") ?? undefined,
    };
    const result = await options.action(parsed.data, context);
    return jsonOk(result.data, requestId, { status: result.status, headers });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
