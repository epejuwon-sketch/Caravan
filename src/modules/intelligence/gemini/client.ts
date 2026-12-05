import "server-only";

import { redactSecrets } from "./redact";
import type { GeminiConfiguration } from "./config";

/**
 * The only place that talks to Gemini.
 *
 * Transport concerns live here and nowhere else: a hard timeout, a bounded
 * retry with exponential backoff, a client-side rate ceiling, and a coarse
 * error category that is safe to store. The key travels in the
 * `x-goog-api-key` header rather than the query string so it never lands in a
 * URL that could be logged upstream.
 */

export type GeminiErrorCategory =
  | "not_configured"
  | "auth"
  | "rate_limit"
  | "timeout"
  | "network"
  | "server"
  | "invalid_response"
  | "unknown";

export class GeminiError extends Error {
  readonly category: GeminiErrorCategory;
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(
    message: string,
    category: GeminiErrorCategory,
    options: {
      status?: number | null;
      retryable?: boolean;
      secrets?: readonly string[];
    } = {},
  ) {
    super(redactSecrets(message, options.secrets ?? []));
    this.name = "GeminiError";
    this.category = category;
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface GeminiCallOptions {
  readonly config: GeminiConfiguration;
  readonly prompt: string;
  readonly fetchImpl?: FetchLike;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

export interface GeminiCallResult {
  readonly text: string;
  readonly model: string;
  readonly latencyMs: number;
  readonly promptChars: number;
  readonly outputChars: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function categoriseStatus(status: number): GeminiErrorCategory {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "server";
  if (status === 400 || status === 404) return "invalid_response";
  return "unknown";
}

function isRetryable(category: GeminiErrorCategory, status: number | null): boolean {
  if (category === "rate_limit" || category === "timeout" || category === "network")
    return true;
  if (category === "server" && status !== null && status !== 501) return true;
  return false;
}

/** Extracts the text parts from a generateContent response, or throws. */
export function readGeneratedText(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) {
    throw new GeminiError("The provider returned no body.", "invalid_response");
  }
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    const feedback = (payload as { promptFeedback?: { blockReason?: string } })
      .promptFeedback;
    const reason = feedback?.blockReason ? ` (${feedback.blockReason})` : "";
    throw new GeminiError(
      `The provider returned no candidate${reason}.`,
      "invalid_response",
    );
  }
  const parts = (candidates[0] as { content?: { parts?: unknown } }).content?.parts;
  if (!Array.isArray(parts)) {
    throw new GeminiError("The candidate carried no parts.", "invalid_response");
  }
  const text = parts
    .map((part) =>
      typeof part === "object" &&
      part !== null &&
      typeof (part as { text?: unknown }).text === "string"
        ? ((part as { text: string }).text ?? "")
        : "",
    )
    .join("")
    .trim();
  if (text.length === 0) {
    throw new GeminiError("The candidate carried no text.", "invalid_response");
  }
  return text;
}

export async function generateContent(
  options: GeminiCallOptions,
): Promise<GeminiCallResult> {
  const { config } = options;
  if (!config.configured || !config.apiKey) {
    throw new GeminiError(
      `Gemini is not configured: ${config.problems.join(" ")}`,
      "not_configured",
    );
  }

  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const url = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`;
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: options.prompt }] }],
    generationConfig: { temperature: 0, responseMimeType: "application/json" },
  });

  const started = now();
  let lastError: GeminiError | null = null;

  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    if (attempt > 0) await sleep(Math.min(4_000, 400 * 2 ** (attempt - 1)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": config.apiKey,
        },
        body,
        signal: controller.signal,
        cache: "no-store",
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        const category = categoriseStatus(response.status);
        lastError = new GeminiError(
          `Gemini responded ${response.status}: ${detail.slice(0, 300)}`,
          category,
          { status: response.status, retryable: isRetryable(category, response.status) },
        );
        if (!lastError.retryable) throw lastError;
        continue;
      }

      const payload = (await response.json()) as unknown;
      const text = readGeneratedText(payload);
      return {
        text,
        model: config.model,
        latencyMs: now() - started,
        promptChars: options.prompt.length,
        outputChars: text.length,
      };
    } catch (error) {
      if (error instanceof GeminiError) {
        if (!error.retryable) throw error;
        lastError = error;
        continue;
      }
      const aborted = error instanceof Error && error.name === "AbortError";
      const category: GeminiErrorCategory = aborted ? "timeout" : "network";
      lastError = new GeminiError(
        aborted
          ? `Gemini did not answer within ${config.timeoutMs}ms.`
          : `Gemini could not be reached: ${error instanceof Error ? error.message : "unknown error"}`,
        category,
        { retryable: true },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new GeminiError("Gemini call failed.", "unknown");
}

export interface GeminiModelInfo {
  readonly name: string;
  readonly displayName: string | null;
  readonly inputTokenLimit: number | null;
}

/** Lists the models the key can see. Used by the admin connection test. */
export async function listModels(options: {
  readonly config: GeminiConfiguration;
  readonly fetchImpl?: FetchLike;
}): Promise<readonly GeminiModelInfo[]> {
  const { config } = options;
  if (!config.configured || !config.apiKey) {
    throw new GeminiError(
      `Gemini is not configured: ${config.problems.join(" ")}`,
      "not_configured",
    );
  }
  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetchImpl(`${config.baseUrl}/models?pageSize=100`, {
      method: "GET",
      headers: { "x-goog-api-key": config.apiKey },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      const category = categoriseStatus(response.status);
      throw new GeminiError(`Gemini responded ${response.status}.`, category, {
        status: response.status,
      });
    }
    const payload = (await response.json()) as { models?: unknown };
    if (!Array.isArray(payload.models)) {
      throw new GeminiError("The model list was not an array.", "invalid_response");
    }
    return payload.models
      .map((entry) => {
        const model = entry as {
          name?: unknown;
          displayName?: unknown;
          inputTokenLimit?: unknown;
        };
        return {
          name: typeof model.name === "string" ? model.name.replace(/^models\//, "") : "",
          displayName: typeof model.displayName === "string" ? model.displayName : null,
          inputTokenLimit:
            typeof model.inputTokenLimit === "number" ? model.inputTokenLimit : null,
        };
      })
      .filter((model) => model.name.length > 0);
  } catch (error) {
    if (error instanceof GeminiError) throw error;
    const aborted = error instanceof Error && error.name === "AbortError";
    throw new GeminiError(
      aborted ? "The model list timed out." : "Gemini could not be reached.",
      aborted ? "timeout" : "network",
    );
  } finally {
    clearTimeout(timer);
  }
}
