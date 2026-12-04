import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getDatabase } from "@/modules/database/client";
import { getPublicOpportunity } from "@/modules/opportunities/service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    await enforceRateLimit(request, "opportunity-detail", 120);
    const { slug } = await context.params;
    const opportunity = await getPublicOpportunity(getDatabase(), slug);
    if (!opportunity) {
      throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    }
    return jsonOk(opportunity, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
