import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { listAssessmentsForOpportunity } from "@/modules/assessment/engine";
import { getDatabase } from "@/modules/database/client";
import { buildOpportunityInspection } from "@/modules/review/inspection";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Reviewer inspection: classification, provenance, verification state, open
 * data-quality findings and assessment explanations for one record. Requires
 * an active reviewer grant with queue-read permission; it is not a public read.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "review-inspection", 120);

    const { id } = await context.params;
    const db = getDatabase();
    const inspection = await buildOpportunityInspection(db, actor, id);
    const assessments = await listAssessmentsForOpportunity(db, id, 10);
    return jsonOk({ inspection, assessments }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
