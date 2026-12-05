import { describe, expect, it } from "vitest";

import {
  estimateCostMicros,
  formatMicrosAsUsd,
  MODEL_RATES,
  rateForModel,
} from "@/modules/intelligence/gemini/pricing";

describe("cost estimation", () => {
  it("prices a known model from the published rate card", () => {
    const estimate = estimateCostMicros({
      model: "gemini-3.5-flash-lite",
      promptTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    // $0.30 input + $2.50 output for a million tokens each.
    expect(estimate.known).toBe(true);
    expect(estimate.micros).toBe(2_800_000);
  });

  it("scales linearly for a realistic call", () => {
    const estimate = estimateCostMicros({
      model: "gemini-3.5-flash-lite",
      promptTokens: 2_000,
      outputTokens: 500,
    });
    // 2000 * 0.30 + 500 * 2.50 = 600 + 1250 micro-dollars.
    expect(estimate.micros).toBe(1_850);
  });

  it("returns COST_UNKNOWN for a model it cannot price", () => {
    const estimate = estimateCostMicros({
      model: "gemini-unlisted-model",
      promptTokens: 100,
      outputTokens: 100,
    });
    expect(estimate.known).toBe(false);
    expect(estimate.micros).toBeNull();
    expect(estimate.rate).toBeNull();
  });

  it("returns COST_UNKNOWN when the provider reported no tokens", () => {
    const estimate = estimateCostMicros({
      model: "gemini-3.5-flash-lite",
      promptTokens: null,
      outputTokens: 100,
    });
    expect(estimate.known).toBe(false);
    expect(estimate.micros).toBeNull();
  });

  it("records where each rate came from", () => {
    for (const rate of MODEL_RATES) {
      expect(rate.sourceUrl).toBe("https://ai.google.dev/gemini-api/docs/pricing");
      expect(rate.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(rateForModel("gemini-3.5-flash-lite")?.inputPerMillionUsd).toBe(0.3);
  });

  it("formats micro-dollars without inventing precision", () => {
    expect(formatMicrosAsUsd(1_850)).toBe("0.001850");
    expect(formatMicrosAsUsd(null)).toBeNull();
  });
});
