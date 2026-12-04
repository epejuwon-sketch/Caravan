import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { listIntegrationHealth } from "@/modules/integrations/registry";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface IntegrationsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: IntegrationsRouteDeps = { actor: getActor, db: getDatabase };

export function createIntegrationsRoute(deps: IntegrationsRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "integrations-read", 60);
      const integrations = await listIntegrationHealth(deps.db(), actor);
      return jsonOk({ integrations }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

const route = createIntegrationsRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
