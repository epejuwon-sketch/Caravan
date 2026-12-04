import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import {
  configureIntegration,
  disconnectIntegration,
} from "@/modules/integrations/registry";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface IntegrationRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: IntegrationRouteDeps = { actor: getActor, db: getDatabase };

const configureSchema = z.object({
  configuration: z.record(z.string(), z.unknown()),
});

export function createIntegrationRoute(deps: IntegrationRouteDeps = defaultDeps) {
  async function PATCH(
    request: Request,
    context: { params: Promise<{ provider: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "integrations-write", 20);

      const parsed = configureSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the configuration.", { code: "BAD_REQUEST" });
      }
      const { provider } = await context.params;
      const integration = await configureIntegration(deps.db(), actor, {
        provider,
        configuration: parsed.data.configuration,
      });
      return jsonOk({ integration }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function DELETE(
    request: Request,
    context: { params: Promise<{ provider: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "integrations-write", 20);
      const { provider } = await context.params;
      const integration = await disconnectIntegration(deps.db(), actor, provider);
      return jsonOk({ integration }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { PATCH, DELETE };
}

const route = createIntegrationRoute();
export const PATCH = (
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> => route.PATCH(request, context);
export const DELETE = (
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> => route.DELETE(request, context);
