import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertSameOrigin } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { runConnectionTest } from "@/modules/integrations/registry";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface IntegrationTestDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: IntegrationTestDeps = { actor: getActor, db: getDatabase };

export function createIntegrationTestRoute(deps: IntegrationTestDeps = defaultDeps) {
  async function POST(
    request: Request,
    context: { params: Promise<{ provider: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "integration-test", 10);
      const { provider } = await context.params;
      const result = await runConnectionTest(deps.db(), actor, provider);
      return jsonOk(result, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST };
}

const route = createIntegrationTestRoute();
export const POST = (
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> => route.POST(request, context);
