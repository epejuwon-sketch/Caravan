import "server-only";

/**
 * Gemini configuration.
 *
 * The key is read from the server environment only. Nothing in this module is
 * importable from a client component, and `describeConfiguration` never returns
 * the key itself — only whether one is present, which is what an operator needs
 * to tell a missing key from a wrong one.
 *
 * Every limit has a default and a ceiling. An operator can tighten a limit; no
 * environment value can remove one.
 */

/**
 * `gemini-2.5-flash` was deprecated and, since 2026-12-01, Google routes those
 * requests to `gemini-3.5-flash-lite`. The default is the model that actually
 * answers, and `generateContent` reports any routing it observes rather than
 * hiding it.
 */
export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/** Bump when the prompt text changes, so an evaluation names what it tested. */
export const GEMINI_PROMPT_VERSION = "opportunity-extraction/v2";

export interface GeminiConfiguration {
  readonly configured: boolean;
  readonly apiKey: string | null;
  readonly model: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  /** Characters of source text allowed into one prompt. */
  readonly maxInputChars: number;
  /** Output tokens requested from the provider, thinking tokens included. */
  readonly maxOutputTokens: number;
  /** Client-side ceiling, per process, independent of the provider quota. */
  readonly requestsPerMinute: number;
  /** Calls one discovery run may make. */
  readonly maxRequestsPerRun: number;
  /** Calls the platform may make in a rolling 24 hours. */
  readonly maxRequestsPerDay: number;
  /** Spend ceiling in US dollars for the same window. 0 disables the cap. */
  readonly maxDailySpendUsd: number;
  /** Reasons the configuration is unusable. Empty when `configured` is true. */
  readonly problems: readonly string[];
}

function readNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(raw);
  if (raw === undefined || raw.trim() === "" || !Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function readInteger(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return Math.trunc(readNumber(raw, fallback, min, max));
}

export type EnvironmentLike = Readonly<Record<string, string | undefined>>;

export function readGeminiConfiguration(
  env: EnvironmentLike = process.env,
): GeminiConfiguration {
  const rawKey = env.GEMINI_API_KEY?.trim() ?? "";
  const model = env.GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL;
  const timeoutMs = readInteger(env.GEMINI_TIMEOUT_MS, 20_000, 2_000, 60_000);
  const maxRetries = readInteger(env.GEMINI_MAX_RETRIES, 2, 0, 3);
  const maxInputChars = readInteger(env.GEMINI_MAX_INPUT_CHARS, 24_000, 1_000, 40_000);
  const maxOutputTokens = readInteger(env.GEMINI_MAX_OUTPUT_TOKENS, 2_048, 128, 8_192);
  const requestsPerMinute = readInteger(env.GEMINI_REQUESTS_PER_MINUTE, 20, 1, 120);
  const maxRequestsPerRun = readInteger(env.GEMINI_MAX_REQUESTS_PER_RUN, 8, 1, 50);
  const maxRequestsPerDay = readInteger(env.GEMINI_MAX_REQUESTS_PER_DAY, 200, 1, 2_000);
  const maxDailySpendUsd = readNumber(env.GEMINI_MAX_DAILY_SPEND_USD, 5, 0, 1_000);

  const problems: string[] = [];
  if (rawKey.length === 0) problems.push("GEMINI_API_KEY is not set.");
  else if (rawKey.length < 20) problems.push("GEMINI_API_KEY looks truncated.");
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(model)) {
    problems.push("GEMINI_MODEL is not a valid model identifier.");
  }

  return {
    configured: problems.length === 0,
    apiKey: problems.length === 0 ? rawKey : null,
    model,
    baseUrl: env.GEMINI_BASE_URL?.trim() || GEMINI_BASE_URL,
    timeoutMs,
    maxRetries,
    maxInputChars,
    maxOutputTokens,
    requestsPerMinute,
    maxRequestsPerRun,
    maxRequestsPerDay,
    maxDailySpendUsd,
    problems,
  };
}

/** Safe description for an admin screen or a log line. Never includes the key. */
export function describeConfiguration(configuration: GeminiConfiguration) {
  return {
    provider: "gemini" as const,
    configured: configuration.configured,
    model: configuration.model,
    promptVersion: GEMINI_PROMPT_VERSION,
    timeoutMs: configuration.timeoutMs,
    maxRetries: configuration.maxRetries,
    maxInputChars: configuration.maxInputChars,
    maxOutputTokens: configuration.maxOutputTokens,
    requestsPerMinute: configuration.requestsPerMinute,
    maxRequestsPerRun: configuration.maxRequestsPerRun,
    maxRequestsPerDay: configuration.maxRequestsPerDay,
    maxDailySpendUsd: configuration.maxDailySpendUsd,
    problems: configuration.problems,
  };
}
