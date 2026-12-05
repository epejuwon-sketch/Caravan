import "server-only";

/**
 * Gemini configuration.
 *
 * The key is read from the server environment only. Nothing in this module is
 * importable from a client component, and `describeConfiguration` never returns
 * the key itself — only whether one is present, which is what an operator needs
 * to tell a missing key from a wrong one.
 */

export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export interface GeminiConfiguration {
  readonly configured: boolean;
  readonly apiKey: string | null;
  readonly model: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  /** Reasons the configuration is unusable. Empty when `configured` is true. */
  readonly problems: readonly string[];
}

function readInteger(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export type EnvironmentLike = Readonly<Record<string, string | undefined>>;

export function readGeminiConfiguration(
  env: EnvironmentLike = process.env,
): GeminiConfiguration {
  const rawKey = env.GEMINI_API_KEY?.trim() ?? "";
  const model = env.GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL;
  const timeoutMs = readInteger(env.GEMINI_TIMEOUT_MS, 20_000, 2_000, 60_000);
  const maxRetries = readInteger(env.GEMINI_MAX_RETRIES, 2, 0, 3);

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
    problems,
  };
}

/** Safe description for an admin screen or a log line. Never includes the key. */
export function describeConfiguration(configuration: GeminiConfiguration) {
  return {
    provider: "gemini" as const,
    configured: configuration.configured,
    model: configuration.model,
    timeoutMs: configuration.timeoutMs,
    maxRetries: configuration.maxRetries,
    problems: configuration.problems,
  };
}
