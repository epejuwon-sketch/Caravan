import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertSameOrigin } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { testConnection } from "@/modules/intelligence/service";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AdminIntelligenceTestDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AdminIntelligenceTestDeps = { actor: getActor, db: getDatabase };

/**
 * Operator-triggered provider test.
 *
 * The call is a real request to the provider. A missing key, a wrong key and a
 * refused request each produce a failure; none of them is reported as success.
 */
export function createAdminIntelligenceTestRoute(
  deps: AdminIntelligenceTestDeps = defaultDeps,
) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "admin-intelligence-test", 5);
      const result = await testConnection(deps.db(), actor);
      return jsonOk(result, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST };
}

export const { POST } = createAdminIntelligenceTestRoute();
