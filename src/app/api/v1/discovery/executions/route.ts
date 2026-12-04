import { z } from "zod";

import { assertSameOrigin } from "@/modules/auth/http";
import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import {
  listExecutionsForReviewer,
  startExecutionForReviewer,
} from "@/modules/discovery/services/governance-service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const startSchema = z.object({
  sourceId: z.string().uuid(),
  dryRun: z.boolean().default(false),
});

export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "discovery-executions", 60);

    const url = new URL(request.url);
    const sourceId = url.searchParams.get("sourceId") ?? undefined;
    const limitParam = url.searchParams.get("limit");
    const parsedLimit = limitParam ? Number(limitParam) : 50;
    const limit = Number.isFinite(parsedLimit) ? Math.min(parsedLimit, 200) : 50;

    const executions = await listExecutionsForReviewer(getDatabase(), actor, {
      ...(sourceId ? { sourceId } : {}),
      limit,
    });
    return jsonOk({ executions, count: executions.length }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}

/**
 * Starts one manual execution. It is a real run: it fails when discovery or
 * outbound retrieval is disabled, and it never publishes anything.
 */
export async function POST(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    assertSameOrigin(request);
    await enforceRateLimit(request, "discovery-run", 10);

    const body = startSchema.parse(await request.json());
    const result = await startExecutionForReviewer(getDatabase(), actor, body);
    return jsonOk({ execution: result }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
