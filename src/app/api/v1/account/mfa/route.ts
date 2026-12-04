import { enforceRateLimit } from "@/app/api/v1/lib";
import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { getMfaStatus, startEnrolment } from "@/modules/security/mfa";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface MfaRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

export function createMfaRoute(deps: MfaRouteDeps) {
  return {
    async GET(request: Request): Promise<Response> {
      const requestId = resolveRequestId(request);
      try {
        const actor = await deps.actor();
        if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
        return jsonOk(await getMfaStatus(deps.db(), actor), requestId);
      } catch (error) {
        return jsonError(error, requestId);
      }
    },

    async POST(request: Request): Promise<Response> {
      const requestId = resolveRequestId(request);
      try {
        assertSameOrigin(request);
        assertJsonRequest(request);
        const actor = await deps.actor();
        if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
        await enforceRateLimit(request, "mfa-enrol", 10, { identity: actor.userId });
        const enrolment = await startEnrolment(deps.db(), actor);
        return jsonOk(enrolment, requestId);
      } catch (error) {
        return jsonError(error, requestId);
      }
    },
  };
}

export const GET = (request: Request): Promise<Response> =>
  createMfaRoute({ actor: getActor, db: getDatabase }).GET(request);

export const POST = (request: Request): Promise<Response> =>
  createMfaRoute({ actor: getActor, db: getDatabase }).POST(request);
