import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { listOpportunityStatusHistory } from "@/modules/database/repositories";
import * as evidenceRepo from "@/modules/database/repositories/evidence";
import { requireReviewer } from "@/modules/review/authorisation";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Change history for one opportunity: status transitions plus the outcome of
 * every source re-check. Reviewer-only.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "opportunity-changes", 60);

    const { id } = await context.params;
    const db = getDatabase();
    await requireReviewer(db, actor, "review_candidate.inspect");
    const admin = systemContext("admin_console");

    const history = await listOpportunityStatusHistory(db, admin, id);
    const sources = await evidenceRepo.listSources(db, admin, id);
    const checks = [];
    for (const source of sources) {
      const outcomes = await evidenceRepo.listSourceChecks(db, admin, source.id);
      checks.push({ sourceId: source.id, sourceUrl: source.sourceUrl, outcomes });
    }

    return jsonOk({ opportunityId: id, history, checks }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
