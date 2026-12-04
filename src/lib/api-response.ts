import { NextResponse } from "next/server";

import { AppError, toAppError } from "./errors";
import { createLogger } from "./logger";

const log = createLogger({ module: "api" });

export interface ApiSuccessBody<T> {
  readonly ok: true;
  readonly data: T;
  readonly requestId: string;
}

export interface ApiFailureBody {
  readonly ok: false;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId: string;
    readonly details?: Record<string, unknown>;
  };
}

export function jsonOk<T>(
  data: T,
  requestId: string,
  init: ResponseInit = {},
): NextResponse<ApiSuccessBody<T>> {
  return NextResponse.json<ApiSuccessBody<T>>(
    { ok: true, data, requestId },
    { status: 200, ...init, headers: { "cache-control": "no-store", ...init.headers } },
  );
}

export function jsonError(
  error: unknown,
  requestId: string,
  init: ResponseInit = {},
): NextResponse<ApiFailureBody> {
  const appError: AppError = toAppError(error);
  const body: ApiFailureBody = {
    ok: false,
    error: {
      code: appError.code,
      message: appError.expose ? appError.message : "An unexpected error occurred.",
      requestId,
      ...(appError.expose && appError.details ? { details: appError.details } : {}),
    },
  };

  const level = appError.status >= 500 ? "error" : "warn";
  log[level]("API request failed", {
    requestId,
    code: appError.code,
    status: appError.status,
    error: appError,
  });

  const retryAfter = appError.details?.retryAfterSeconds;
  const retryHeaders =
    appError.code === "RATE_LIMITED" && typeof retryAfter === "number"
      ? { "retry-after": String(retryAfter) }
      : {};

  return NextResponse.json<ApiFailureBody>(body, {
    status: appError.status,
    ...init,
    headers: { "cache-control": "no-store", ...retryHeaders, ...init.headers },
  });
}
