import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { listDuplicateCandidatesForReviewer } from "@/modules/discovery/services/governance-service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Duplicate matches waiting for a human decision. Nothing is merged here. */
export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "discovery-duplicates", 60);

    const matches = await listDuplicateCandidatesForReviewer(getDatabase(), actor);
    return jsonOk({ matches, count: matches.length }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
