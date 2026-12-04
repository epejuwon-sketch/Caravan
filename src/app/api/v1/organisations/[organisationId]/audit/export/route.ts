import { jsonError } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { parseAuditFilters } from "@/modules/audit/filters";
import { exportOrganisationAudit } from "@/modules/audit/query";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AuditExportRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AuditExportRouteDeps = { actor: getActor, db: getDatabase };

export function createAuditExportRoute(deps: AuditExportRouteDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "audit-export", 5);
      const { organisationId } = await context.params;
      const filters = parseAuditFilters(new URL(request.url));
      const file = await exportOrganisationAudit(
        deps.db(),
        actor,
        organisationId,
        filters,
      );
      return new Response(file.body, {
        status: 200,
        headers: {
          "content-type": `${file.contentType}; charset=utf-8`,
          "content-disposition": `attachment; filename="${file.filename}"`,
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

const route = createAuditExportRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.GET(request, context);
