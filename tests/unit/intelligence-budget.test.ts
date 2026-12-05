import { describe, expect, it } from "vitest";

import { createRunBudget } from "@/modules/intelligence/budget";
import { readGeminiConfiguration } from "@/modules/intelligence/gemini/config";

describe("run budget", () => {
  it("allows exactly the granted calls", () => {
    const budget = createRunBudget(2);
    budget.take();
    budget.take();
    expect(budget.remaining).toBe(0);
    expect(budget.used).toBe(2);
    expect(() => budget.take()).toThrowError(/limited to 2 AI calls/);
  });

  it("does not advance the counter when it refuses", () => {
    const budget = createRunBudget(1);
    budget.take();
    expect(() => budget.take()).toThrow();
    expect(budget.used).toBe(1);
  });
});

describe("configuration limits", () => {
  it("clamps every limit to a safe range", () => {
    const configuration = readGeminiConfiguration({
      GEMINI_API_KEY: "AIza-clamp-test-key-000000000000",
      GEMINI_MAX_INPUT_CHARS: "999999999",
      GEMINI_MAX_OUTPUT_TOKENS: "999999999",
      GEMINI_REQUESTS_PER_MINUTE: "999999",
      GEMINI_MAX_REQUESTS_PER_RUN: "999999",
      GEMINI_MAX_REQUESTS_PER_DAY: "999999",
      GEMINI_MAX_DAILY_SPEND_USD: "999999",
    });
    expect(configuration.maxInputChars).toBe(40_000);
    expect(configuration.maxOutputTokens).toBe(8_192);
    expect(configuration.requestsPerMinute).toBe(120);
    expect(configuration.maxRequestsPerRun).toBe(50);
    expect(configuration.maxRequestsPerDay).toBe(2_000);
    expect(configuration.maxDailySpendUsd).toBe(1_000);
  });

  it("cannot be raised above the ceiling by a negative or empty value", () => {
    const configuration = readGeminiConfiguration({
      GEMINI_API_KEY: "AIza-clamp-test-key-000000000000",
      GEMINI_MAX_INPUT_CHARS: "-5",
      GEMINI_MAX_REQUESTS_PER_DAY: "",
    });
    expect(configuration.maxInputChars).toBe(1_000);
    expect(configuration.maxRequestsPerDay).toBe(200);
  });

  it("defaults to a bounded daily spend", () => {
    const configuration = readGeminiConfiguration({
      GEMINI_API_KEY: "AIza-clamp-test-key-000000000000",
    });
    expect(configuration.maxDailySpendUsd).toBe(5);
    expect(configuration.maxRequestsPerDay).toBe(200);
  });
});
