import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { listSourcesForReviewer } from "@/modules/discovery/services/governance-service";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface SourcesRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: SourcesRouteDeps = { actor: getActor, db: getDatabase };

/** The discovery source registry. Reviewer-only: it exposes internal review state. */
export function createSourcesRoute(deps: SourcesRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "sources-read", 60);

      const sources = await listSourcesForReviewer(deps.db(), actor);
      return jsonOk({ sources, count: sources.length }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

export const { GET } = createSourcesRoute();
