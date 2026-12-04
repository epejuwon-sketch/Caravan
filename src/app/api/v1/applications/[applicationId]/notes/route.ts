import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { addNote, listNotes } from "@/modules/applications/notes";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  body: z.string().trim().min(1).max(10_000),
  visibility: z.enum(["applicant", "internal"]).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-notes", 120);
    const { applicationId } = await context.params;
    return jsonOk(
      { notes: await listNotes(getDatabase(), actor, applicationId) },
      requestId,
    );
  } catch (error) {
    return jsonError(error, requestId);
  }
}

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
    await enforceRateLimit(request, "application-notes", 120);

    const parsed = schema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the note.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const note = await addNote(getDatabase(), actor, {
      applicationId,
      body: parsed.data.body,
      visibility: parsed.data.visibility,
    });
    return jsonOk({ note }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
