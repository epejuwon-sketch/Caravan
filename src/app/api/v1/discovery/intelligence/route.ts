import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { assertSameOrigin } from "@/modules/auth/http";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { requireReviewer } from "@/modules/review/authorisation";
import {
  analyseSourceForReviewer,
  intelligenceStatus,
} from "@/modules/intelligence/service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const analyseSchema = z.object({
  sourceId: z.string().uuid(),
  url: z.string().url().max(2048).nullable().optional(),
});

export interface IntelligenceRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: IntelligenceRouteDeps = { actor: getActor, db: getDatabase };

/**
 * Provider status and on-demand analysis.
 *
 * GET reports configuration and telemetry without ever returning the key.
 * POST retrieves one registered source through the discovery fetcher and asks
 * Gemini for suggestions. It creates no opportunities and changes no
 * verification state.
 */
export function createIntelligenceRoute(deps: IntelligenceRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "intelligence-status", 30);
      await requireReviewer(deps.db(), actor, "source.read");

      const status = await intelligenceStatus(deps.db());
      return jsonOk(status, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      assertSameOrigin(request);
      await enforceRateLimit(request, "intelligence-analyse", 5);

      const body = analyseSchema.parse(await request.json());
      const result = await analyseSourceForReviewer(deps.db(), actor, {
        sourceId: body.sourceId,
        url: body.url ?? null,
        requestId,
      });
      return jsonOk(result, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

export const { GET, POST } = createIntelligenceRoute();
