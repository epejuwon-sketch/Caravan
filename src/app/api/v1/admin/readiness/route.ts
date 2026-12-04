import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { listReadinessClaimsForReview } from "@/modules/readiness/review";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ReadinessQueueDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ReadinessQueueDeps = { actor: getActor, db: getDatabase };

export function createReadinessQueueRoute(deps: ReadinessQueueDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "readiness-review", 60);
      const claims = await listReadinessClaimsForReview(deps.db(), actor, {
        pendingOnly: true,
      });
      return jsonOk({ claims }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

const route = createReadinessQueueRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
