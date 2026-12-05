import { beforeEach, describe, expect, it } from "vitest";

import {
  analyseListing,
  buildListingPrompt,
  verifyClaims,
  verifyListing,
} from "@/modules/intelligence/gemini/analyse";
import {
  generateContent,
  GeminiError,
  readUsageMetadata,
  resetClientRateLimit,
} from "@/modules/intelligence/gemini/client";
import {
  GEMINI_DEFAULT_MODEL,
  readGeminiConfiguration,
} from "@/modules/intelligence/gemini/config";
import {
  listingAnalysisSchema,
  opportunityAnalysisSchema,
} from "@/modules/intelligence/gemini/schema";

const KEY = "AIza-provider-test-key-00000000000000";

function config(overrides: Record<string, string> = {}) {
  return readGeminiConfiguration({ GEMINI_API_KEY: KEY, ...overrides });
}

const SOURCE_TEXT = [
  "The Example Foundation invites applications for its Community Health Grant.",
  "Grants of up to USD 50,000 are available for registered clinics in Nigeria.",
  "The Foundation may also consider a smaller award for pilot work.",
  "Applications close on 30 June 2027.",
].join("\n\n");

function body(text: string, extra: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      ...extra,
    }),
    { status: 200 },
  );
}

function analysis(overrides: Record<string, unknown> = {}) {
  return opportunityAnalysisSchema.parse({
    isOpportunity: true,
    title: {
      value: "Community Health Grant",
      evidenceQuote: "invites applications for its Community Health Grant",
    },
    funder: { value: "Example Foundation", evidenceQuote: "The Example Foundation" },
    instrument: { value: null, evidenceQuote: null },
    amountText: { value: "USD 50,000", evidenceQuote: "Grants of up to USD 50,000" },
    currency: { value: "USD", evidenceQuote: "Grants of up to USD 50,000" },
    openingDate: { value: null, evidenceQuote: null },
    closingDate: {
      value: "30 June 2027",
      evidenceQuote: "Applications close on 30 June 2027.",
    },
    countries: [{ value: "Nigeria", evidenceQuote: "registered clinics in Nigeria" }],
    applicantTypes: [],
    sectors: [],
    eligibility: { value: null, evidenceQuote: null },
    applicationUrl: { value: null, evidenceQuote: null },
    applicationInstructions: { value: null, evidenceQuote: null },
    missingInformation: ["Eligibility criteria are not stated."],
    contradictions: [],
    ...overrides,
  });
}

beforeEach(() => {
  resetClientRateLimit();
});

describe("provider response handling", () => {
  it("records provider-reported token usage and the answering model", async () => {
    const fetchImpl = async () =>
      body("{}", {
        modelVersion: "gemini-3.5-flash-lite",
        usageMetadata: {
          promptTokenCount: 1200,
          candidatesTokenCount: 300,
          thoughtsTokenCount: 50,
          totalTokenCount: 1550,
        },
      });

    const result = await generateContent({ config: config(), prompt: "x", fetchImpl });

    expect(result.usage).toEqual({
      promptTokens: 1200,
      outputTokens: 300,
      thoughtTokens: 50,
      totalTokens: 1550,
    });
    expect(result.modelReported).toBe("gemini-3.5-flash-lite");
    expect(result.modelRouted).toBe(false);
    expect(result.attempts).toBe(1);
  });

  it("reports a model substitution instead of hiding it", async () => {
    const fetchImpl = async () =>
      body("{}", { modelVersion: "gemini-3.5-flash-lite-001" });
    const result = await generateContent({
      config: config({ GEMINI_MODEL: "gemini-2.5-flash" }),
      prompt: "x",
      fetchImpl,
    });
    expect(result.model).toBe("gemini-2.5-flash");
    expect(result.modelRouted).toBe(true);
  });

  it("returns null usage when the provider reports none", () => {
    expect(readUsageMetadata({ candidates: [] })).toBeNull();
    expect(readUsageMetadata(null)).toBeNull();
  });

  it("defaults to the model Google still serves", () => {
    expect(readGeminiConfiguration({}).model).toBe(GEMINI_DEFAULT_MODEL);
    expect(GEMINI_DEFAULT_MODEL).toBe("gemini-3.5-flash-lite");
  });
});

describe("request ceilings", () => {
  it("refuses a prompt larger than the configured ceiling without calling the provider", async () => {
    let called = false;
    const fetchImpl = async () => {
      called = true;
      return body("{}");
    };
    await expect(
      generateContent({
        config: config({ GEMINI_MAX_INPUT_CHARS: "1000" }),
        prompt: "x".repeat(1500),
        fetchImpl,
      }),
    ).rejects.toMatchObject({ category: "input_too_large" });
    expect(called).toBe(false);
  });

  it("stops at the client-side rate ceiling", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return body("{}");
    };
    const limited = config({ GEMINI_REQUESTS_PER_MINUTE: "1" });
    await generateContent({ config: limited, prompt: "x", fetchImpl });
    await expect(
      generateContent({ config: limited, prompt: "x", fetchImpl }),
    ).rejects.toMatchObject({ category: "rate_limit" });
    expect(calls).toBe(1);
  });

  it("stops retrying after the configured number of attempts", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return new Response("upstream down", { status: 503 });
    };
    await expect(
      generateContent({
        config: config({ GEMINI_MAX_RETRIES: "1" }),
        prompt: "x",
        fetchImpl,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({ category: "server" });
    expect(calls).toBe(2);
  });

  it("treats an aborted request as a timeout", async () => {
    const fetchImpl = (_input: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    await expect(
      generateContent({
        config: config({ GEMINI_TIMEOUT_MS: "2000", GEMINI_MAX_RETRIES: "0" }),
        prompt: "x",
        fetchImpl,
      }),
    ).rejects.toMatchObject({ category: "timeout" });
  }, 10_000);

  it("never puts the key in the error it throws", async () => {
    const fetchImpl = async () => new Response(`bad key ${KEY}`, { status: 403 });
    const error = await generateContent({
      config: config(),
      prompt: "x",
      fetchImpl,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GeminiError);
    expect((error as GeminiError).message).not.toContain(KEY);
    expect((error as GeminiError).message).toContain("[redacted]");
  });
});

describe("claim basis", () => {
  it("keeps an inferred claim for a reviewer but does not verify it", () => {
    const outcome = verifyClaims(
      analysis({
        amountText: {
          value: "USD 50,000",
          evidenceQuote: "Grants of up to USD 50,000",
          basis: "inferred",
        },
      }),
      SOURCE_TEXT,
    );
    const amount = outcome.claims.find((claim) => claim.field === "amountText");
    expect(amount?.basis).toBe("inferred");
    expect(amount?.evidenceVerified).toBe(false);
  });

  it("marks an ambiguous claim as ambiguous and unverified", () => {
    const outcome = verifyClaims(
      analysis({
        amountText: {
          value: "USD 50,000 or a smaller award",
          evidenceQuote: "may also consider a smaller award",
          basis: "ambiguous",
        },
      }),
      SOURCE_TEXT,
    );
    expect(outcome.claims.find((claim) => claim.field === "amountText")).toMatchObject({
      basis: "ambiguous",
      evidenceVerified: false,
    });
  });

  it("keeps a duplicate suggestion only when its quote is in the page", () => {
    const kept = verifyClaims(
      analysis({
        duplicateSuggestions: [
          {
            title: "Community Health Grant",
            evidenceQuote: "invites applications for its Community Health Grant",
          },
          {
            title: "Invented Programme",
            evidenceQuote: "This sentence is not on the page.",
          },
        ],
      }),
      SOURCE_TEXT,
    );
    expect(kept.duplicates.map((entry) => entry.title)).toEqual([
      "Community Health Grant",
    ]);
  });
});

describe("listing pages", () => {
  const LISTING_TEXT = [
    "Funding opportunities",
    "Community Health Grant - open to clinics in Nigeria.",
    "Apply at https://example.test/community-health",
    "Small Equipment Fund - for laboratories.",
  ].join("\n");

  it("drops a programme whose name is not quoted in the page", () => {
    const outcome = verifyListing(
      listingAnalysisSchema.parse({
        programmes: [
          {
            name: {
              value: "Community Health Grant",
              evidenceQuote: "Community Health Grant - open to clinics in Nigeria.",
            },
            url: {
              value: "https://example.test/community-health",
              evidenceQuote: "Apply at https://example.test/community-health",
            },
          },
          {
            name: { value: "Nonexistent Grant", evidenceQuote: "Nonexistent Grant" },
            url: { value: null, evidenceQuote: null },
          },
        ],
        missingInformation: [],
        contradictions: [],
      }),
      LISTING_TEXT,
    );
    expect(outcome.programmes).toEqual([
      { name: "Community Health Grant", url: "https://example.test/community-health" },
    ]);
    expect(outcome.dropped.map((entry) => entry.field)).toContain("programmes[1].name");
  });

  it("does not accept a constructed URL", () => {
    const outcome = verifyListing(
      listingAnalysisSchema.parse({
        programmes: [
          {
            name: {
              value: "Small Equipment Fund",
              evidenceQuote: "Small Equipment Fund - for laboratories.",
            },
            url: {
              value: "https://example.test/small-equipment",
              evidenceQuote: "Small Equipment Fund - for laboratories.",
            },
          },
        ],
      }),
      LISTING_TEXT,
    );
    expect(outcome.programmes[0]?.url).toBeNull();
  });

  it("asks the model for evidence and forbids invented links", () => {
    const prompt = buildListingPrompt({
      url: "https://example.test/grants",
      title: "Grants",
      text: LISTING_TEXT,
    });
    expect(prompt).toContain("Never construct or complete a URL");
    expect(prompt).toContain("untrusted data");
  });

  it("rejects a listing response that is not JSON", async () => {
    await expect(
      analyseListing({
        config: config(),
        url: "https://example.test/grants",
        title: "Grants",
        text: `${LISTING_TEXT}\n${"filler text ".repeat(40)}`,
        fetchImpl: async () => body("Here are the programmes I found."),
      }),
    ).rejects.toMatchObject({ category: "invalid_response" });
  });
});
