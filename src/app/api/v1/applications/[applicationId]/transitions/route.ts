import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { transitionApplication } from "@/modules/applications/service";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  toStatus: z.enum(["draft", "preparing", "ready_to_submit", "withdrawn"]),
  note: z.string().trim().max(2000).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-transition", 60);

    const parsed = schema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the status change.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const application = await transitionApplication(getDatabase(), actor, {
      applicationId,
      toStatus: parsed.data.toStatus,
      note: parsed.data.note ?? null,
    });
    return jsonOk({ application }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
