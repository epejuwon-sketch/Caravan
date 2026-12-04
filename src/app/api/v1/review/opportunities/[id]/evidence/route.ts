import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getOpportunityEvidenceForReviewer } from "@/modules/discovery/services/governance-service";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Evidence attached to one opportunity, with its re-check history and claims.
 * Reviewer-only: it includes reviewer notes and unreviewed material.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "opportunity-evidence", 60);

    const { id } = await context.params;
    const evidence = await getOpportunityEvidenceForReviewer(getDatabase(), actor, id);
    return jsonOk(evidence, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
