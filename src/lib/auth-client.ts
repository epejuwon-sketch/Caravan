"use client";

import type { ApiFailureBody, ApiSuccessBody } from "./api-response";

export interface AuthApiError {
  readonly code: string;
  readonly message: string;
  readonly fields?: Record<string, string[]>;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;
}

export type AuthApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly error: AuthApiError };

/**
 * Posts JSON to an auth endpoint and normalises the response envelope.
 * Network failures are reported as a generic error, never as a success.
 */
export async function sendJson<T>(
  url: string,
  body: unknown,
  method: "POST" | "PATCH" | "PUT" | "DELETE" = "POST",
): Promise<AuthApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    return {
      ok: false,
      status: 0,
      error: {
        code: "NETWORK_ERROR",
        message:
          "The request could not be completed. Check your connection and try again.",
      },
    };
  }

  if (response.ok) {
    const payload = (await response.json().catch(() => null)) as ApiSuccessBody<T> | null;
    if (!payload?.ok) {
      return {
        ok: false,
        status: response.status,
        error: {
          code: "INVALID_RESPONSE",
          message: "The server returned an unreadable response.",
        },
      };
    }
    return { ok: true, status: response.status, data: payload.data };
  }

  const payload = (await response.json().catch(() => null)) as ApiFailureBody | null;
  const details = payload?.error.details;
  const fields = details?.fields;
  return {
    ok: false,
    status: response.status,
    error: {
      code: payload?.error.code ?? "UNKNOWN",
      message:
        payload?.error.message ??
        "The request could not be completed. Try again in a moment.",
      ...(fields && typeof fields === "object"
        ? { fields: fields as Record<string, string[]> }
        : {}),
      ...(details ? { details } : {}),
      ...(payload?.error.requestId ? { requestId: payload.error.requestId } : {}),
    },
  };
}

export function postAuthJson<T>(url: string, body: unknown): Promise<AuthApiResult<T>> {
  return sendJson<T>(url, body, "POST");
}
