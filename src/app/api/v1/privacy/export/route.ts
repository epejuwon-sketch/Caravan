import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { exportPersonalData } from "@/modules/privacy/service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ExportRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ExportRouteDeps = { actor: getActor, db: getDatabase };

export function createExportRoute(deps: ExportRouteDeps = defaultDeps) {
  return async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor)
        throw new AppError("Sign in to export your data.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "privacy-export", 5);

      const bundle = await exportPersonalData(deps.db(), actor);
      return jsonOk({ export: bundle }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  };
}

export const GET = (request: Request): Promise<Response> => createExportRoute()(request);
