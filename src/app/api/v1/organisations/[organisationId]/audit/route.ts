import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { parseAuditFilters } from "@/modules/audit/filters";
import { listOrganisationAudit } from "@/modules/audit/query";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface OrganisationAuditRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: OrganisationAuditRouteDeps = { actor: getActor, db: getDatabase };

export function createOrganisationAuditRoute(
  deps: OrganisationAuditRouteDeps = defaultDeps,
) {
  async function GET(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "audit-read", 60);
      const { organisationId } = await context.params;
      const filters = parseAuditFilters(new URL(request.url));
      const page = await listOrganisationAudit(deps.db(), actor, organisationId, filters);
      return jsonOk(page, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

const route = createOrganisationAuditRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.GET(request, context);
