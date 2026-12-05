import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as reviewRepo from "@/modules/database/repositories/review";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import * as discoveryRepo from "@/modules/discovery/repositories";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";
import { assertBudget, readBudget } from "@/modules/intelligence/budget";
import { readGeminiConfiguration } from "@/modules/intelligence/gemini/config";
import * as intelligenceRepo from "@/modules/intelligence/repository";
import { analyseSourceForReviewer, testConnection } from "@/modules/intelligence/service";

import { actorFor, makeReviewer, truncateRegistry } from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");
const KEY = "AIza-db-test-key-000000000000000000";

function sourceInput(slug: string, host: string): DiscoverySourceInput {
  return {
    slug,
    name: `Source ${slug}`,
    category: "government_portal",
    baseUrl: `https://${host}/grants`,
    countryCode: "NG",
    languages: ["en"],
    retrievalMethod: "html",
    strategy: "listing_page",
    allowedDomains: [host],
    pollingIntervalMinutes: 1440,
    reliability: "unknown",
    config: { region: "africa" },
  };
}

async function truncateIntelligence(): Promise<void> {
  await getDatabase().execute(sql`truncate table ai_invocations, ai_suggestions cascade`);
}

describe("intelligence usage accounting", () => {
  let reviewerId: string;

  beforeAll(async () => {
    await runMigrations(getDatabase());
    await seedReferenceData(getDatabase());
  });

  beforeEach(async () => {
    await truncateRegistry();
    await truncateIntelligence();
    reviewerId = await makeReviewer("intelligence@example.com");
    await reviewRepo.grantReviewer(getDatabase(), ADMIN, {
      userId: reviewerId,
      grantedByUserId: reviewerId,
      reason: "Test fixture: AI oversight.",
      permissions: ["discovery.run", "platform.operate", "source.read"],
    });
  });

  it("sums provider-reported tokens and known cost over the window", async () => {
    await intelligenceRepo.recordInvocation(getDatabase(), {
      model: "gemini-3.5-flash-lite",
      modelReported: "gemini-3.5-flash-lite",
      purpose: "opportunity_extraction",
      status: "succeeded",
      latencyMs: 800,
      promptTokens: 2_000,
      outputTokens: 500,
      totalTokens: 2_500,
      attempts: 1,
      estimatedCostMicros: 1_850,
      promptVersion: "opportunity-extraction/v2",
    });
    await intelligenceRepo.recordInvocation(getDatabase(), {
      model: "gemini-3.5-flash-lite",
      purpose: "opportunity_extraction",
      status: "failed",
      errorCategory: "timeout",
    });

    const usage = await intelligenceRepo.usageWindow(getDatabase(), 24);
    expect(usage.requests).toBe(2);
    expect(usage.succeeded).toBe(1);
    expect(usage.failed).toBe(1);
    expect(usage.promptTokens).toBe(2_000);
    expect(usage.outputTokens).toBe(500);
    expect(usage.estimatedCostMicros).toBe(1_850);
    expect(usage.unpricedRequests).toBe(0);
    expect(usage.avgLatencyMs).toBe(800);
    expect(usage.maxLatencyMs).toBe(800);
  });

  it("counts a call with no known price as unpriced rather than free", async () => {
    await intelligenceRepo.recordInvocation(getDatabase(), {
      model: "gemini-unlisted-model",
      purpose: "opportunity_extraction",
      status: "succeeded",
      promptTokens: 10,
      outputTokens: 10,
    });
    const usage = await intelligenceRepo.usageWindow(getDatabase(), 24);
    expect(usage.estimatedCostMicros).toBeNull();
    expect(usage.unpricedRequests).toBe(1);
  });

  it("stops a call once the daily request ceiling is used", async () => {
    const configuration = readGeminiConfiguration({
      GEMINI_API_KEY: KEY,
      GEMINI_MAX_REQUESTS_PER_DAY: "1",
    });
    await intelligenceRepo.recordInvocation(getDatabase(), {
      model: configuration.model,
      purpose: "opportunity_extraction",
      status: "succeeded",
    });

    const budget = await readBudget(getDatabase(), configuration);
    expect(budget.exhausted).toBe(true);
    expect(budget.remainingRequests).toBe(0);
    await expect(assertBudget(getDatabase(), configuration)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("stops a call once the daily spend ceiling is used", async () => {
    const configuration = readGeminiConfiguration({
      GEMINI_API_KEY: KEY,
      GEMINI_MAX_DAILY_SPEND_USD: "0.0001",
    });
    await intelligenceRepo.recordInvocation(getDatabase(), {
      model: configuration.model,
      purpose: "opportunity_extraction",
      status: "succeeded",
      promptTokens: 1_000,
      outputTokens: 1_000,
      estimatedCostMicros: 2_800,
    });

    const budget = await readBudget(getDatabase(), configuration);
    expect(budget.exhausted).toBe(true);
    expect(budget.remainingMicros).toBe(0);
  });

  it("keeps an inferred suggestion labelled and unverified", async () => {
    const invocation = await intelligenceRepo.recordInvocation(getDatabase(), {
      model: "gemini-3.5-flash-lite",
      purpose: "opportunity_extraction",
      status: "succeeded",
    });
    await intelligenceRepo.recordSuggestions(getDatabase(), {
      invocationId: invocation.id,
      sourceId: null,
      documentUrl: "https://example.org/grant",
      claims: [
        {
          field: "amountText",
          value: "USD 50,000",
          evidenceQuote: "Grants of up to USD 50,000",
          basis: "inferred",
          confidenceBasisPoints: 8_000,
          evidenceVerified: false,
        },
        {
          field: "title",
          value: "Grant",
          evidenceQuote: "The Grant is open.",
          basis: "explicit",
          confidenceBasisPoints: null,
          evidenceVerified: true,
        },
      ],
      dropped: [],
      duplicates: [
        {
          title: "Existing Grant",
          evidenceQuote: "The Grant is open.",
        },
      ],
    });

    const counts = await intelligenceRepo.suggestionCounts(getDatabase());
    expect(counts.verified).toBe(1);
    expect(counts.inferred).toBe(2);

    const rows = await intelligenceRepo.suggestionsForInvocation(
      getDatabase(),
      invocation.id,
    );
    const duplicate = rows.find((row) => row.field === "duplicate_suggestion");
    expect(duplicate?.value).toBe("Existing Grant");
    expect(duplicate?.evidenceVerified).toBe(false);
  });

  it("records a skipped call and touches no opportunity when the provider is absent", async () => {
    const source = await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("intel-test-source", "example.test"),
    );
    await activateSource(source.id);

    const [before] = await getDatabase()
      .select({ count: sql<number>`count(*)::int` })
      .from(sql`opportunities`);

    await expect(
      analyseSourceForReviewer(
        getDatabase(),
        actorFor(reviewerId),
        { sourceId: source.id },
        { env: {} },
      ),
    ).rejects.toMatchObject({ code: "NOT_CONFIGURED" });

    const [after] = await getDatabase()
      .select({ count: sql<number>`count(*)::int` })
      .from(sql`opportunities`);
    expect(after?.count).toBe(before?.count);

    const [skipped] = await intelligenceRepo.listRecentInvocations(getDatabase(), 1);
    expect(skipped?.status).toBe("skipped");
    expect(skipped?.errorCategory).toBe("not_configured");
    expect(skipped?.promptVersion).toBe("opportunity-extraction/v2");
  });

  it("refuses a provider test to a reviewer without platform operation", async () => {
    const outsider = await makeReviewer("outsider-intelligence@example.com");
    await reviewRepo.grantReviewer(getDatabase(), ADMIN, {
      userId: outsider,
      grantedByUserId: outsider,
      reason: "Test fixture: discovery only.",
      permissions: ["discovery.run"],
    });

    await expect(
      testConnection(getDatabase(), actorFor(outsider), {
        env: { GEMINI_API_KEY: KEY },
        fetchImpl: async () => new Response("{}", { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const rows = await intelligenceRepo.listRecentInvocations(getDatabase(), 5);
    expect(rows).toHaveLength(0);
  });

  it("records a real provider answer with its tokens and cost", async () => {
    const result = await testConnection(getDatabase(), actorFor(reviewerId), {
      env: { GEMINI_API_KEY: KEY },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
            modelVersion: "gemini-3.5-flash-lite",
            usageMetadata: { promptTokenCount: 2_000, candidatesTokenCount: 500 },
          }),
          { status: 200 },
        ),
    });

    expect(result.live).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.tokens).toEqual({ prompt: 2_000, output: 500, total: null });
    expect(result.estimatedCostMicros).toBe(1_850);

    const [row] = await intelligenceRepo.listRecentInvocations(getDatabase(), 1);
    expect(row?.purpose).toBe("connection_test");
    expect(row?.status).toBe("succeeded");
    expect(row?.promptTokens).toBe(2_000);
    expect(row?.estimatedCostMicros).toBe(1_850);
    expect(row?.modelReported).toBe("gemini-3.5-flash-lite");
  });

  it("reports a rejected key as a failure, not a success", async () => {
    await expect(
      testConnection(getDatabase(), actorFor(reviewerId), {
        env: { GEMINI_API_KEY: KEY },
        fetchImpl: async () => new Response(`API key not valid ${KEY}`, { status: 403 }),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const [row] = await intelligenceRepo.listRecentInvocations(getDatabase(), 1);
    expect(row?.status).toBe("failed");
    expect(row?.errorCategory).toBe("auth");
  });
});
