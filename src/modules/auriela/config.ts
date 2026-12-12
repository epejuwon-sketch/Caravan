import {
  DEFAULT_AURIELA_MODEL,
  SUPPORTED_AURIELA_PROVIDERS,
  type AurielaUnavailableReason,
  type FundingIntelligenceProvider,
  type SupportedAurielaProvider,
} from './contract';
import { createGeminiProvider } from './gemini';

export type AurielaRuntimeConfig = {
  provider: SupportedAurielaProvider;
  model: string;
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
};

export type ProviderResolution =
  | { ok: true; provider: FundingIntelligenceProvider }
  | { ok: false; reason: AurielaUnavailableReason };

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';

function positiveInt(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

/** Retries may legitimately be zero, so this accepts 0 instead of replacing it. */
function retryCount(value: string | undefined, fallback: number, max: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

/**
 * Reads provider configuration from the environment. The credential never leaves
 * this server-side module: nothing here is exported to a client component.
 */
export function readAurielaConfig(
  env: Record<string, string | undefined> = process.env,
): ProviderResolution {
  const name = env.AURIELA_PROVIDER?.trim().toLowerCase();
  if (!name) {
    return { ok: false, reason: 'provider_not_configured' };
  }
  if (!(SUPPORTED_AURIELA_PROVIDERS as readonly string[]).includes(name)) {
    // An unknown provider is reported as such. It is never mapped onto a
    // supported one, because that would answer with a provider nobody selected.
    return { ok: false, reason: 'provider_unsupported' };
  }

  const apiKey = env.AURIELA_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, reason: 'credential_missing' };
  }

  const config: AurielaRuntimeConfig = {
    provider: name as SupportedAurielaProvider,
    model: env.AURIELA_MODEL?.trim() || DEFAULT_AURIELA_MODEL,
    apiKey,
    baseUrl: (env.AURIELA_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    timeoutMs: positiveInt(env.AURIELA_TIMEOUT_MS, 20_000, 120_000),
    maxRetries: retryCount(env.AURIELA_MAX_RETRIES, 2, 5),
  };

  return { ok: true, provider: createGeminiProvider(config) };
}
