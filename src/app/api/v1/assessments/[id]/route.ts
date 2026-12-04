import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { getAssessment } from "@/modules/assessment/engine";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "assessment-read", 120);
    const { id } = await context.params;
    const assessment = await getAssessment(getDatabase(), actor, id);
    return jsonOk({ assessment }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
