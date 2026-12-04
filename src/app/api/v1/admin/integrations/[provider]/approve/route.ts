import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertSameOrigin } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { approveProductionUse } from "@/modules/integrations/registry";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ApproveIntegrationDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ApproveIntegrationDeps = { actor: getActor, db: getDatabase };

export function createApproveIntegrationRoute(
  deps: ApproveIntegrationDeps = defaultDeps,
) {
  async function POST(
    request: Request,
    context: { params: Promise<{ provider: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "integration-approve", 10);
      const { provider } = await context.params;
      const integration = await approveProductionUse(deps.db(), actor, provider);
      return jsonOk({ integration }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST };
}

const route = createApproveIntegrationRoute();
export const POST = (
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> => route.POST(request, context);
