import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getAward, recordAward } from "@/modules/applications/awards";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  amountMinor: z.number().int().positive(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  awardedAt: z.iso.datetime(),
  evidenceNote: z.string().trim().min(1).max(4000),
  funderReference: z.string().trim().max(120).nullable().optional(),
  conditions: z.string().max(8000).nullable().optional(),
  reportingObligations: z.string().max(8000).nullable().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-award", 120);
    const { applicationId } = await context.params;
    return jsonOk(
      { award: await getAward(getDatabase(), actor, applicationId) },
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
    await enforceRateLimit(request, "application-award", 60);

    const parsed = schema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the award details.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const award = await recordAward(getDatabase(), actor, {
      applicationId,
      ...parsed.data,
      awardedAt: new Date(parsed.data.awardedAt),
    });
    return jsonOk({ award }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
