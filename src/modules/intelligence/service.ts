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

import {
  analyseDocument,
  type AnalysisOutcome,
  type DroppedClaim,
  type VerifiedClaim,
} from "./gemini/analyse";
import { GeminiError } from "./gemini/client";
import {
  describeConfiguration,
  readGeminiConfiguration,
  type EnvironmentLike,
} from "./gemini/config";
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
  readonly latencyMs: number;
  readonly documentUrl: string;
  readonly isOpportunity: boolean;
  readonly claims: readonly VerifiedClaim[];
  readonly dropped: readonly DroppedClaim[];
  readonly missingInformation: readonly string[];
  readonly contradictions: readonly string[];
}

export async function analyseSourceForReviewer(
  db: Database,
  actor: Actor,
  input: AnalyseInput,
  dependencies: { readonly fetcher?: Fetcher; readonly env?: EnvironmentLike } = {},
): Promise<AnalyseResult> {
  await requireReviewer(db, actor, "discovery.run");

  const source = await discoveryRepo.findSourceById(db, ADMIN, input.sourceId);
  if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });

  const configuration = readGeminiConfiguration(dependencies.env ?? process.env);
  if (!configuration.configured) {
    await repo.recordInvocation(db, {
      model: configuration.model,
      purpose: "opportunity_extraction",
      status: "skipped",
      errorCategory: "not_configured",
      sourceId: source.id,
      documentUrl: input.url ?? source.baseUrl,
      requestId: input.requestId ?? null,
    });
    throw new AppError(`Gemini is not configured. ${configuration.problems.join(" ")}`, {
      code: "NOT_CONFIGURED",
    });
  }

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

  try {
    const { outcome, call } = await analyseDocument({
      config: configuration,
      url: page.finalUrl,
      title: document.title,
      text: document.text,
    });

    const invocation = await repo.recordInvocation(db, {
      model: call.model,
      purpose: "opportunity_extraction",
      status: "succeeded",
      latencyMs: call.latencyMs,
      promptChars: call.promptChars,
      outputChars: call.outputChars,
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
    });

    return {
      invocationId: invocation.id,
      model: call.model,
      latencyMs: call.latencyMs,
      documentUrl: page.finalUrl,
      ...summarise(outcome),
    };
  } catch (error) {
    const category = error instanceof GeminiError ? error.category : "unknown";
    await repo.recordInvocation(db, {
      model: configuration.model,
      purpose: "opportunity_extraction",
      status: "failed",
      errorCategory: category,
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

function summarise(outcome: AnalysisOutcome) {
  return {
    isOpportunity: outcome.isOpportunity,
    claims: outcome.claims,
    dropped: outcome.dropped,
    missingInformation: outcome.missingInformation,
    contradictions: outcome.contradictions,
  };
}

/** Safe status for the admin console. Never includes the key. */
export async function intelligenceStatus(
  db: Database,
  env: EnvironmentLike = process.env,
) {
  const configuration = readGeminiConfiguration(env);
  const [invocations, suggestions] = await Promise.all([
    repo.invocationSummary(db),
    repo.suggestionCounts(db),
  ]);
  return {
    ...describeConfiguration(configuration),
    invocations,
    suggestions,
  };
}
