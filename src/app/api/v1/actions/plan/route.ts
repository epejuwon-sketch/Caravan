import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { buildActionPlan } from "@/modules/readiness/actions";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const planSchema = z.object({
  opportunityId: z.uuid(),
  organisationId: z.uuid().optional(),
});

export interface ActionPlanRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ActionPlanRouteDeps = { actor: getActor, db: getDatabase };

export function createActionPlanRoute(deps: ActionPlanRouteDeps = defaultDeps) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "actions-write", 30);

      const parsed = planSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the action plan request.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const actions = await buildActionPlan(deps.db(), actor, parsed.data);
      return jsonOk({ actions }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST };
}

export const POST = (request: Request): Promise<Response> =>
  createActionPlanRoute().POST(request);
