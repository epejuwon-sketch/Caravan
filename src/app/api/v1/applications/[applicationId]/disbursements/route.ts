import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { addDisbursement, advanceDisbursement } from "@/modules/applications/awards";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const createSchema = z.object({
  amountMinor: z.number().int().positive(),
  plannedAt: z.iso.datetime().nullable().optional(),
  sequence: z.number().int().positive().max(100).optional(),
});

const advanceSchema = z.object({
  disbursementId: z.uuid(),
  evidenceNote: z.string().trim().min(1).max(4000),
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
    await enforceRateLimit(request, "application-disbursements", 60);

    const parsed = createSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the instalment.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const disbursement = await addDisbursement(getDatabase(), actor, {
      applicationId,
      amountMinor: parsed.data.amountMinor,
      plannedAt: parsed.data.plannedAt ? new Date(parsed.data.plannedAt) : null,
      sequence: parsed.data.sequence,
    });
    return jsonOk({ disbursement }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-disbursements", 60);

    const parsed = advanceSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the instalment update.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const result = await advanceDisbursement(getDatabase(), actor, {
      applicationId,
      disbursementId: parsed.data.disbursementId,
      evidenceNote: parsed.data.evidenceNote,
    });
    return jsonOk({ disbursement: result }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
