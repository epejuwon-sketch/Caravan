import "server-only";

/**
 * Token pricing, transcribed from the provider's published rate card.
 *
 * A price is only used when the model identifier matches an entry exactly. A
 * model the table does not know produces COST_UNKNOWN rather than an estimate,
 * because a guessed price is worse than no price: it would be shown to an
 * operator as if it were measured.
 */

export interface ModelRate {
  readonly model: string;
  /** USD per 1,000,000 input tokens, standard paid tier. */
  readonly inputPerMillionUsd: number;
  /** USD per 1,000,000 output tokens, thinking tokens included. */
  readonly outputPerMillionUsd: number;
  readonly sourceUrl: string;
  readonly verifiedOn: string;
  readonly note: string;
}

export const MODEL_RATES: readonly ModelRate[] = [
  {
    model: "gemini-3.5-flash-lite",
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-03",
    note: "Standard paid tier. A free-tier key is billed at zero; the estimate here is the paid rate, so it is an upper bound.",
  },
  {
    model: "gemini-2.5-flash",
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-03",
    note: "Deprecated. Since 2026-12-01 requests are routed to gemini-3.5-flash-lite and billed at that model's rates, which are the same.",
  },
];

export function rateForModel(model: string): ModelRate | null {
  return MODEL_RATES.find((rate) => rate.model === model) ?? null;
}

export interface CostEstimate {
  readonly known: boolean;
  readonly micros: number | null;
  readonly rate: ModelRate | null;
  /** True when the reported model differs from the one priced. */
  readonly routed: boolean;
}

/**
 * One millionth of a US dollar, so costs stay integer arithmetic. At $0.30 per
 * million tokens one token costs exactly 0.3 micro-dollars, so
 * `tokens * pricePerMillion` is already the micro-dollar amount.
 */
export function estimateCostMicros(input: {
  readonly model: string;
  readonly promptTokens: number | null;
  readonly outputTokens: number | null;
}): CostEstimate {
  const rate = rateForModel(input.model);
  if (!rate) return { known: false, micros: null, rate: null, routed: false };
  if (input.promptTokens === null || input.outputTokens === null) {
    return { known: false, micros: null, rate, routed: false };
  }
  const micros = Math.round(
    input.promptTokens * rate.inputPerMillionUsd +
      input.outputTokens * rate.outputPerMillionUsd,
  );
  return { known: true, micros, rate, routed: false };
}

export function formatMicrosAsUsd(micros: number | null): string | null {
  if (micros === null) return null;
  return (micros / 1_000_000).toFixed(6);
}
