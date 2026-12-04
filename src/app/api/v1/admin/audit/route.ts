import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { parseAuditFilters } from "@/modules/audit/filters";
import { listPlatformAudit } from "@/modules/audit/query";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface PlatformAuditRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: PlatformAuditRouteDeps = { actor: getActor, db: getDatabase };

export function createPlatformAuditRoute(deps: PlatformAuditRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "audit-read", 60);
      const url = new URL(request.url);
      const organisationId = url.searchParams.get("organisationId")?.trim() || undefined;
      const page = await listPlatformAudit(deps.db(), actor, {
        ...parseAuditFilters(url),
        organisationId,
      });
      return jsonOk(page, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

const route = createPlatformAuditRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
