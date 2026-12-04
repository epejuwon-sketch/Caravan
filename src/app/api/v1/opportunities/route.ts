import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getDatabase } from "@/modules/database/client";
import { parseSearchParams } from "@/modules/search/schema";
import { searchOpportunities } from "@/modules/search/service";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Public catalogue search.
 *
 * Only published records are visible here. Invalid parameters are rejected
 * with a 400 rather than silently ignored, so a client never believes a filter
 * was applied when it was not.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    await enforceRateLimit(request, "search", 60);
    const url = new URL(request.url);
    const input = parseSearchParams(url.searchParams);
    const result = await searchOpportunities(getDatabase(), input);
    return jsonOk(result, requestId);
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") {
      return jsonError(
        new AppError("Check the search filters and try again.", {
          code: "BAD_REQUEST",
          details: { fields: (error as unknown as { issues: unknown }).issues },
        }),
        requestId,
      );
    }
    return jsonError(error, requestId);
  }
}
