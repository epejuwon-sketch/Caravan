import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase } from "@/modules/database/client";
import { updateActionStatus } from "@/modules/readiness/actions";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const patchSchema = z.object({
  status: z.enum(["open", "in_progress", "done", "dismissed"]),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "actions-write", 60);

    const parsed = patchSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the action update.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }
    const { id } = await context.params;
    const action = await updateActionStatus(getDatabase(), actor, id, parsed.data.status);
    return jsonOk({ action }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
