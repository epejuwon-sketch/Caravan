import "server-only";

import {
  assertHeaderSafe,
  type EmailProviderAdapter,
  type OutboundEmail,
  type ProviderSendContext,
  type ProviderSendResult,
} from "./contract";

/**
 * Resend adapter.
 *
 * One HTTP POST per attempt with a hard timeout, a bounded retry policy for
 * transient failures, and an idempotency key so a retry after a timeout cannot
 * produce a second copy of the same message. The API key is read once into the
 * closure: it is never returned, logged, or placed in an error message, and a
 * provider body is reduced to a status code before it leaves this module.
 */

export interface ResendConfig {
  readonly apiKey: string;
  readonly from: string;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
  readonly retryBaseMs?: number;
}

export interface AdapterDependencies {
  /** Injected so tests never touch the network. */
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

const DEFAULT_BASE_URL = "https://api.resend.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_MS = 250;
const MAX_RETRY_AFTER_MS = 5_000;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
}

export function createResendProvider(
  config: ResendConfig,
  dependencies: AdapterDependencies = {},
): EmailProviderAdapter {
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const retryBaseMs = config.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
  const doFetch = dependencies.fetchImpl ?? fetch;
  const sleep = dependencies.sleep ?? defaultSleep;
  const random = dependencies.random ?? Math.random;

  async function attempt(
    message: OutboundEmail,
  ): Promise<{ result: ProviderSendResult; retryAfter: number | null }> {
    const response = await doFetch(`${baseUrl}/emails`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
        "idempotency-key": message.idempotencyKey,
      },
      body: JSON.stringify({
        from: config.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      let messageId: string | undefined;
      try {
        const body = (await response.json()) as { id?: unknown };
        if (typeof body.id === "string") messageId = body.id;
      } catch {
        // A 2xx with an unreadable body still means the provider accepted it.
      }
      return {
        result: { delivered: true, messageId, retryable: false, attempts: 0 },
        retryAfter: null,
      };
    }

    const status = response.status;
    const retryable = status === 429 || status >= 500;
    return {
      result: {
        delivered: false,
        errorCode: status === 429 ? "rate_limited" : `http_${status}`,
        retryable,
        attempts: 0,
      },
      retryAfter: retryable ? retryAfterMs(response) : null,
    };
  }

  return {
    name: "resend",
    async send(message: OutboundEmail, context: ProviderSendContext) {
      assertHeaderSafe(message);
      let last: ProviderSendResult = {
        delivered: false,
        errorCode: "not_attempted",
        retryable: false,
        attempts: 0,
      };

      for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber += 1) {
        if (context.signal.aborted) {
          return {
            delivered: false,
            errorCode: "aborted",
            retryable: false,
            attempts: attemptNumber - 1,
          };
        }
        try {
          const { result, retryAfter } = await attempt(message);
          last = { ...result, attempts: attemptNumber };
          if (result.delivered || !result.retryable) return last;
          if (attemptNumber === maxAttempts) return last;
          const backoff = retryAfter ?? retryBaseMs * 2 ** (attemptNumber - 1);
          await sleep(Math.round(backoff * (0.5 + random() * 0.5)));
        } catch (error) {
          // A timeout or socket failure is transient; the message may or may
          // not have been accepted, and the idempotency key makes a retry safe.
          const timedOut =
            error instanceof Error &&
            (error.name === "TimeoutError" || error.name === "AbortError");
          last = {
            delivered: false,
            errorCode: timedOut ? "timeout" : "network_error",
            retryable: true,
            attempts: attemptNumber,
          };
          if (attemptNumber === maxAttempts) return last;
          await sleep(Math.round(retryBaseMs * 2 ** (attemptNumber - 1)));
        }
      }
      return last;
    },
  };
}
