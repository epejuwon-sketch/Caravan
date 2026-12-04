import { jsonError } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { parseAuditFilters } from "@/modules/audit/filters";
import { exportPlatformAudit } from "@/modules/audit/query";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface PlatformAuditExportDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: PlatformAuditExportDeps = { actor: getActor, db: getDatabase };

export function createPlatformAuditExportRoute(
  deps: PlatformAuditExportDeps = defaultDeps,
) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "audit-export", 5);
      const url = new URL(request.url);
      const organisationId = url.searchParams.get("organisationId")?.trim() || undefined;
      const file = await exportPlatformAudit(deps.db(), actor, {
        ...parseAuditFilters(url),
        organisationId,
      });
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

const route = createPlatformAuditExportRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
