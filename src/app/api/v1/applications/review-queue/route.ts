import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { listApplicationsForReview } from "@/modules/applications/review";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ReviewQueueDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ReviewQueueDeps = { actor: getActor, db: getDatabase };

export function createApplicationReviewQueueRoute(deps: ReviewQueueDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "application-review", 120);
      const limit = Number(new URL(request.url).searchParams.get("limit") ?? 50);
      const entries = await listApplicationsForReview(
        deps.db(),
        actor,
        Number.isFinite(limit) && limit > 0 ? limit : 50,
      );
      return jsonOk({ entries }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

export const GET = (request: Request): Promise<Response> =>
  createApplicationReviewQueueRoute().GET(request);
