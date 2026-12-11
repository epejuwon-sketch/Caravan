/**
 * One bounded HTTP call, shared by every provider adapter.
 *
 * Providers are remote and untrusted: the call has a hard timeout, the body is
 * read as text and parsed defensively, and nothing about the request (headers,
 * credentials) is ever returned in the result.
 */

export type FetchLike = typeof fetch;

export type HttpOutcome = {
  status: number;
  /** Parsed JSON, or null when the body was empty or not JSON. */
  body: unknown;
  /** True when the request never produced an HTTP response. */
  unreachable: boolean;
};

export const DEFAULT_PROVIDER_TIMEOUT_MS = 10_000;

export async function postForm(
  fetchImpl: FetchLike,
  url: string,
  form: Record<string, string>,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<HttpOutcome> {
  return request(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        ...headers,
      },
      body: new URLSearchParams(form).toString(),
    },
    timeoutMs,
  );
}

export async function postJson(
  fetchImpl: FetchLike,
  url: string,
  payload: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<HttpOutcome> {
  return request(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...headers,
      },
      body: JSON.stringify(payload),
    },
    timeoutMs,
  );
}

async function request(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<HttpOutcome> {
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(Math.min(Math.max(timeoutMs, 1_000), 30_000)),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    return { status: response.status, body: parsed, unreachable: false };
  } catch {
    // A timeout, DNS failure or connection reset is indistinguishable here on
    // purpose: all three mean "no answer", and all three are retryable.
    return { status: 0, body: null, unreachable: true };
  }
}

/** 429 and 5xx are the provider saying "not now"; 4xx is "not like this". */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
}
