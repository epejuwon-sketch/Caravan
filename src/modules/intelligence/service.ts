import "server-only";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { documentFromHtml } from "@/modules/discovery/extraction/document";
import * as discoveryRepo from "@/modules/discovery/repositories";
import { createFetcher, type Fetcher } from "@/modules/discovery/retrieval/fetcher";
import { isHostAllowed } from "@/modules/discovery/retrieval/url-safety";
import { requireReviewer } from "@/modules/review/authorisation";

import { assertBudget, readBudget } from "./budget";
import {
  analyseDocument,
  analyseListing,
  type AnalysisOutcome,
  type DroppedClaim,
  type ListingOutcome,
  type VerifiedClaim,
} from "./gemini/analyse";
import {
  generateContent,
  GeminiError,
  type FetchLike,
  type GeminiCallResult,
} from "./gemini/client";
import {
  describeConfiguration,
  GEMINI_PROMPT_VERSION,
  readGeminiConfiguration,
  type EnvironmentLike,
} from "./gemini/config";
import { estimateCostMicros, formatMicrosAsUsd, rateForModel } from "./gemini/pricing";
import * as repo from "./repository";

/**
 * Reviewer-triggered analysis of one retrieved page.
 *
 * The retrieval path is the discovery engine's own fetcher, so the same
 * allow-list, robots handling, SSRF checks and size limits apply. The result is
 * advisory: it is stored as suggestions with their quotes, and it never writes
 * to an opportunity, a claim or a verification decision.
 */

const ADMIN = systemContext("admin_console");

export interface AnalyseInput {
  readonly sourceId: string;
  readonly url?: string | null;
  readonly requestId?: string | null;
}

export interface AnalyseResult {
  readonly invocationId: string;
  readonly model: string;
  readonly modelReported: string | null;
  readonly modelRouted: boolean;
  readonly promptVersion: string;
  readonly latencyMs: number;
  readonly documentUrl: string;
  readonly estimatedCostMicros: number | null;
  readonly isOpportunity: boolean;
  readonly claims: readonly VerifiedClaim[];
  readonly dropped: readonly DroppedClaim[];
  readonly missingInformation: readonly string[];
  readonly contradictions: readonly string[];
  readonly duplicates: readonly {
    readonly title: string;
    readonly evidenceQuote: string;
  }[];
}

export type AnalyseMode = "opportunity" | "listing";

export interface AnalyseDependencies {
  readonly fetcher?: Fetcher;
  readonly env?: EnvironmentLike;
  readonly fetchImpl?: FetchLike;
  readonly sleep?: (ms: number) => Promise<void>;
}

function costOf(call: {
  modelReported: string | null;
  model: string;
  usage: { promptTokens: number | null; outputTokens: number | null } | null;
}) {
  const estimate = estimateCostMicros({
    model: call.modelReported ?? call.model,
    promptTokens: call.usage?.promptTokens ?? null,
    outputTokens: call.usage?.outputTokens ?? null,
  });
  return estimate.known ? estimate.micros : null;
}

export async function analyseSourceForReviewer(
  db: Database,
  actor: Actor,
  input: AnalyseInput,
  dependencies: AnalyseDependencies = {},
  mode: AnalyseMode = "opportunity",
): Promise<AnalyseResult> {
  await requireReviewer(db, actor, "discovery.run");

  const source = await discoveryRepo.findSourceById(db, ADMIN, input.sourceId);
  if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });

  const configuration = readGeminiConfiguration(dependencies.env ?? process.env);
  if (!configuration.configured) {
    await repo.recordInvocation(db, {
      model: configuration.model,
      purpose: mode === "listing" ? "programme_listing" : "opportunity_extraction",
      status: "skipped",
      errorCategory: "not_configured",
      promptVersion: GEMINI_PROMPT_VERSION,
      sourceId: source.id,
      documentUrl: input.url ?? source.baseUrl,
      requestId: input.requestId ?? null,
    });
    throw new AppError(`Gemini is not configured. ${configuration.problems.join(" ")}`, {
      code: "NOT_CONFIGURED",
    });
  }

  await assertBudget(db, configuration);

  const target = input.url?.trim() || source.baseUrl;
  let host: string;
  try {
    host = new URL(target).hostname;
  } catch {
    throw new AppError("Use a full https URL.", { code: "BAD_REQUEST" });
  }
  if (!isHostAllowed(host, source.allowedDomains)) {
    throw new AppError("The URL is outside this source's allow-list.", {
      code: "FORBIDDEN",
    });
  }

  const fetcher = dependencies.fetcher ?? createFetcher();
  const page = await fetcher.fetch(target, { allowedDomains: source.allowedDomains });
  if (page.status >= 400) {
    throw new AppError(`The source returned HTTP ${page.status}.`, { code: "CONFLICT" });
  }

  const document = documentFromHtml(page.body, page.finalUrl);
  const purpose = mode === "listing" ? "programme_listing" : "opportunity_extraction";

  try {
    const common = {
      config: configuration,
      url: page.finalUrl,
      title: document.title,
      text: document.text,
      ...(dependencies.fetchImpl ? { fetchImpl: dependencies.fetchImpl } : {}),
      ...(dependencies.sleep ? { sleep: dependencies.sleep } : {}),
    };
    let outcome: AnalysisOutcome;
    let call: GeminiCallResult;
    if (mode === "listing") {
      const listing = await analyseListing(common);
      outcome = listingOutcome(listing.outcome);
      call = listing.call;
    } else {
      const analysis = await analyseDocument(common);
      outcome = analysis.outcome;
      call = analysis.call;
    }
    const estimatedCostMicros = costOf(call);
    const invocation = await repo.recordInvocation(db, {
      model: call.model,
      modelReported: call.modelReported,
      purpose,
      status: "succeeded",
      latencyMs: call.latencyMs,
      promptChars: call.promptChars,
      outputChars: call.outputChars,
      promptVersion: GEMINI_PROMPT_VERSION,
      promptTokens: call.usage?.promptTokens ?? null,
      outputTokens: call.usage?.outputTokens ?? null,
      thoughtTokens: call.usage?.thoughtTokens ?? null,
      totalTokens: call.usage?.totalTokens ?? null,
      attempts: call.attempts,
      estimatedCostMicros,
      sourceId: source.id,
      documentUrl: page.finalUrl,
      requestId: input.requestId ?? null,
    });

    await repo.recordSuggestions(db, {
      invocationId: invocation.id,
      sourceId: source.id,
      documentUrl: page.finalUrl,
      claims: outcome.claims,
      dropped: outcome.dropped,
      duplicates: outcome.duplicates,
    });

    return {
      invocationId: invocation.id,
      model: call.model,
      modelReported: call.modelReported,
      modelRouted: call.modelRouted,
      promptVersion: GEMINI_PROMPT_VERSION,
      latencyMs: call.latencyMs,
      documentUrl: page.finalUrl,
      estimatedCostMicros,
      isOpportunity: outcome.isOpportunity,
      claims: outcome.claims,
      dropped: outcome.dropped,
      missingInformation: outcome.missingInformation,
      contradictions: outcome.contradictions,
      duplicates: outcome.duplicates,
    };
  } catch (error) {
    const category = error instanceof GeminiError ? error.category : "unknown";
    await repo.recordInvocation(db, {
      model: configuration.model,
      purpose,
      status: "failed",
      errorCategory: category,
      promptVersion: GEMINI_PROMPT_VERSION,
      sourceId: source.id,
      documentUrl: page.finalUrl,
      requestId: input.requestId ?? null,
    });
    if (error instanceof GeminiError) {
      throw new AppError(`Gemini analysis failed (${error.category}): ${error.message}`, {
        code: "CONFLICT",
      });
    }
    throw error;
  }
}

/** Listing results are reshaped so both modes return the same envelope. */
function listingOutcome(outcome: ListingOutcome): AnalysisOutcome {
  return {
    isOpportunity: outcome.programmes.length > 0,
    claims: outcome.programmes.map((programme, index) => ({
      field: `programme[${index}]`,
      value: programme.url ? `${programme.name} — ${programme.url}` : programme.name,
      evidenceQuote: programme.name,
      basis: "explicit" as const,
      confidenceBasisPoints: null,
      evidenceVerified: true,
    })),
    dropped: outcome.dropped,
    duplicates: [],
    missingInformation: outcome.missingInformation,
    contradictions: outcome.contradictions,
  };
}

export interface ConnectionTestResult {
  readonly provider: "gemini";
  readonly live: true;
  readonly ok: boolean;
  readonly model: string;
  readonly modelReported: string | null;
  readonly modelRouted: boolean;
  readonly latencyMs: number;
  readonly attempts: number;
  readonly promptVersion: string;
  readonly tokens: {
    readonly prompt: number | null;
    readonly output: number | null;
    readonly total: number | null;
  } | null;
  readonly estimatedCostMicros: number | null;
}

/**
 * A real provider request, made by an operator and recorded like any other call.
 *
 * This is the only way an operator can tell a correct key from a plausible one:
 * the call either reaches the provider or it does not. Nothing here simulates
 * success.
 */
export async function testConnection(
  db: Database,
  actor: Actor,
  dependencies: { readonly env?: EnvironmentLike; readonly fetchImpl?: FetchLike } = {},
): Promise<ConnectionTestResult> {
  await requireReviewer(db, actor, "platform.operate");
  const configuration = readGeminiConfiguration(dependencies.env ?? process.env);
  if (!configuration.configured) {
    await repo.recordInvocation(db, {
      model: configuration.model,
      purpose: "connection_test",
      status: "skipped",
      errorCategory: "not_configured",
      promptVersion: GEMINI_PROMPT_VERSION,
    });
    throw new AppError(`Gemini is not configured. ${configuration.problems.join(" ")}`, {
      code: "NOT_CONFIGURED",
    });
  }

  await assertBudget(db, configuration);

  const prompt = [
    "Connection test. Reply with this JSON object and nothing else:",
    '{"ok":true}',
  ].join("\n");

  try {
    const call = await generateContent({
      config: configuration,
      prompt,
      ...(dependencies.fetchImpl ? { fetchImpl: dependencies.fetchImpl } : {}),
    });
    const estimatedCostMicros = costOf(call);
    await repo.recordInvocation(db, {
      model: call.model,
      modelReported: call.modelReported,
      purpose: "connection_test",
      status: "succeeded",
      latencyMs: call.latencyMs,
      promptChars: call.promptChars,
      outputChars: call.outputChars,
      promptVersion: GEMINI_PROMPT_VERSION,
      promptTokens: call.usage?.promptTokens ?? null,
      outputTokens: call.usage?.outputTokens ?? null,
      thoughtTokens: call.usage?.thoughtTokens ?? null,
      totalTokens: call.usage?.totalTokens ?? null,
      attempts: call.attempts,
      estimatedCostMicros,
    });
    return {
      provider: "gemini",
      live: true,
      ok: true,
      model: call.model,
      modelReported: call.modelReported,
      modelRouted: call.modelRouted,
      latencyMs: call.latencyMs,
      attempts: call.attempts,
      promptVersion: GEMINI_PROMPT_VERSION,
      tokens: call.usage
        ? {
            prompt: call.usage.promptTokens,
            output: call.usage.outputTokens,
            total: call.usage.totalTokens,
          }
        : null,
      estimatedCostMicros,
    };
  } catch (error) {
    const category = error instanceof GeminiError ? error.category : "unknown";
    await repo.recordInvocation(db, {
      model: configuration.model,
      purpose: "connection_test",
      status: "failed",
      errorCategory: category,
      promptVersion: GEMINI_PROMPT_VERSION,
    });
    if (error instanceof GeminiError) {
      throw new AppError(
        `The provider test failed (${error.category}): ${error.message}`,
        { code: "CONFLICT" },
      );
    }
    throw error;
  }
}

/** Safe status for the admin console. Never includes the key. */
export async function intelligenceStatus(
  db: Database,
  env: EnvironmentLike = process.env,
) {
  const configuration = readGeminiConfiguration(env);
  const [invocations, suggestions, budget, day, week, failures] = await Promise.all([
    repo.invocationSummary(db),
    repo.suggestionCounts(db),
    readBudget(db, configuration),
    repo.usageWindow(db, 24),
    repo.usageWindow(db, 24 * 7),
    repo.recentFailures(db, 5),
  ]);
  const rate = rateForModel(configuration.model);
  return {
    ...describeConfiguration(configuration),
    invocations,
    suggestions,
    usage: {
      day,
      week,
      estimatedCostUsd: formatMicrosAsUsd(day.estimatedCostMicros),
      costStatus: day.estimatedCostMicros === null ? "COST_UNKNOWN" : "ESTIMATED",
      pricing: rate
        ? {
            inputPerMillionUsd: rate.inputPerMillionUsd,
            outputPerMillionUsd: rate.outputPerMillionUsd,
            sourceUrl: rate.sourceUrl,
            verifiedOn: rate.verifiedOn,
            note: rate.note,
          }
        : null,
      budget: {
        windowHours: budget.windowHours,
        requests: budget.requests,
        maxRequests: budget.maxRequests,
        remainingRequests: budget.remainingRequests,
        spentMicros: budget.spentMicros,
        maxSpendMicros: budget.maxSpendMicros,
        remainingMicros: budget.remainingMicros,
        exhausted: budget.exhausted,
        reason: budget.reason,
      },
    },
    recentFailures: failures,
  };
}
