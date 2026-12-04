import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getSourceHealthForReviewer } from "@/modules/discovery/services/governance-service";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Operational health, kept separate from reliability. A failing site is a
 * retrieval problem, not evidence that the publisher is untrustworthy.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "sources-read", 60);

    const { id } = await context.params;
    const health = await getSourceHealthForReviewer(getDatabase(), actor, id);
    return jsonOk({ health }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
