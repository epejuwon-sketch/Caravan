import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  getApplicationWorkspace,
  updateApplicationReference,
} from "@/modules/applications/service";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ApplicationRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ApplicationRouteDeps = { actor: getActor, db: getDatabase };

const patchSchema = z.object({
  reference: z.string().trim().min(1).max(120).nullable(),
});

export function createApplicationRoute(deps: ApplicationRouteDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ applicationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "application-read", 120);
      const { applicationId } = await context.params;
      const application = await getApplicationWorkspace(deps.db(), actor, applicationId);
      return jsonOk({ application }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function PATCH(
    request: Request,
    context: { params: Promise<{ applicationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "application-write", 60);

      const parsed = patchSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the application update.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }

      const { applicationId } = await context.params;
      await updateApplicationReference(deps.db(), actor, {
        applicationId,
        reference: parsed.data.reference,
      });
      return jsonOk({ updated: true }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, PATCH };
}

const route = createApplicationRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> => route.GET(request, context);
export const PATCH = (
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> => route.PATCH(request, context);
