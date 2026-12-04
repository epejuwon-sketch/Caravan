import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { listActions } from "@/modules/readiness/actions";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ActionsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ActionsRouteDeps = { actor: getActor, db: getDatabase };

export function createActionsRoute(deps: ActionsRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "actions-read", 120);
      const url = new URL(request.url);
      const opportunityId = url.searchParams.get("opportunityId") ?? undefined;
      const actions = await listActions(deps.db(), actor, { opportunityId });
      return jsonOk({ actions }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

export const GET = (request: Request): Promise<Response> =>
  createActionsRoute().GET(request);
