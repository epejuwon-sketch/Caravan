import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { addQuestion, saveResponse } from "@/modules/applications/questions";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const addSchema = z.object({
  prompt: z.string().trim().min(1).max(2000),
  guidance: z.string().max(4000).optional(),
  questionType: z
    .enum(["text", "long_text", "number", "currency", "date", "yes_no"])
    .optional(),
  required: z.boolean().optional(),
  wordLimit: z.number().int().positive().max(10_000).optional(),
  characterLimit: z.number().int().positive().max(50_000).optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

const responseSchema = z.object({
  questionId: z.uuid(),
  body: z.string().max(50_000),
  status: z.enum(["draft", "ready"]).optional(),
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
    await enforceRateLimit(request, "application-questions", 120);

    const parsed = addSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the question.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const question = await addQuestion(getDatabase(), actor, {
      applicationId,
      ...parsed.data,
    });
    return jsonOk({ question }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-questions", 120);

    const parsed = responseSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the response.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const response = await saveResponse(getDatabase(), actor, {
      applicationId,
      questionId: parsed.data.questionId,
      body: parsed.data.body,
      status: parsed.data.status,
    });
    return jsonOk({ response }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
