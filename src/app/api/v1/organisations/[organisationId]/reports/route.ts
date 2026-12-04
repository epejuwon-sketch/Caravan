import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { getOrganisationReport } from "@/modules/organisations/service";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ReportsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ReportsRouteDeps = { actor: getActor, db: getDatabase };

export function createReportsRoute(deps: ReportsRouteDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-reports", 60);
      const { organisationId } = await context.params;
      const report = await getOrganisationReport(deps.db(), actor, organisationId);
      return jsonOk({ report }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

const route = createReportsRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.GET(request, context);
