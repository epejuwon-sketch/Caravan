import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { erasePersonalData } from "@/modules/privacy/service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CONFIRMATION = "DELETE";

export interface DeleteRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: DeleteRouteDeps = { actor: getActor, db: getDatabase };

export function createDeleteRoute(deps: DeleteRouteDeps = defaultDeps) {
  return async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor)
        throw new AppError("Sign in to erase your account.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "privacy-delete", 3);

      const body = await readJsonBody(request);
      const record =
        body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      const confirm = typeof record.confirm === "string" ? record.confirm.trim() : "";
      const reason = typeof record.reason === "string" ? record.reason.trim() : "";

      if (confirm !== CONFIRMATION) {
        throw new AppError(`Type ${CONFIRMATION} to confirm erasure.`, {
          code: "BAD_REQUEST",
          details: { field: "confirm" },
        });
      }
      if (reason.length < 10) {
        throw new AppError("Give a reason of at least 10 characters.", {
          code: "BAD_REQUEST",
          details: { field: "reason" },
        });
      }

      const report = await erasePersonalData(deps.db(), actor, reason);
      return jsonOk({ erased: report.erased, retained: report.retained }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  };
}

export const POST = (request: Request): Promise<Response> => createDeleteRoute()(request);
