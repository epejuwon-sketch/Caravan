import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";
import { intelligenceStatus } from "@/modules/intelligence/service";
import { requireReviewer } from "@/modules/review/authorisation";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AdminIntelligenceDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AdminIntelligenceDeps = { actor: getActor, db: getDatabase };

/**
 * AI provider status, usage and budget.
 *
 * Reading this is a platform operation, so it needs `platform.operate`. The
 * response never contains the key: `describeConfiguration` reports whether one
 * is present, not what it is.
 */
export function createAdminIntelligenceRoute(deps: AdminIntelligenceDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "admin-intelligence-status", 30);
      const db = deps.db();
      await requireReviewer(db, actor, "platform.operate");
      return jsonOk(await intelligenceStatus(db), requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET };
}

export const { GET } = createAdminIntelligenceRoute();
