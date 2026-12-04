import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  deleteBudgetItem,
  getBudget,
  saveBudgetItem,
  saveFundingRequest,
} from "@/modules/applications/budget";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fundingRequestSchema = z.object({
  amountMinor: z.number().int().min(0).nullable(),
  currencyCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  notes: z.string().max(4000).nullable().optional(),
});

const lineSchema = z.object({
  itemId: z.uuid().optional(),
  label: z.string().trim().min(1).max(200),
  description: z.string().max(4000).nullable().optional(),
  justification: z.string().max(4000).nullable().optional(),
  quantity: z.string().regex(/^\d+(\.\d{1,3})?$/),
  unitCostMinor: z.number().int().min(0),
  contribution: z.enum(["requested", "applicant", "other"]).optional(),
  notes: z.string().max(4000).nullable().optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-budget", 120);
    const { applicationId } = await context.params;
    return jsonOk(
      { budget: await getBudget(getDatabase(), actor, applicationId) },
      requestId,
    );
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
    await enforceRateLimit(request, "application-budget", 120);

    const parsed = fundingRequestSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the funding request.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    await saveFundingRequest(getDatabase(), actor, {
      applicationId,
      amountMinor: parsed.data.amountMinor,
      currencyCode: parsed.data.currencyCode,
      notes: parsed.data.notes ?? null,
    });
    return jsonOk({ saved: true }, requestId);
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
    await enforceRateLimit(request, "application-budget", 120);

    const parsed = lineSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the budget line.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const line = await saveBudgetItem(getDatabase(), actor, {
      applicationId,
      ...parsed.data,
    });
    return jsonOk({ line }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-budget", 120);

    const itemId = new URL(request.url).searchParams.get("itemId");
    if (!itemId) throw new AppError('"itemId" is required.', { code: "BAD_REQUEST" });

    const { applicationId } = await context.params;
    await deleteBudgetItem(getDatabase(), actor, { applicationId, itemId });
    return jsonOk({ deleted: true }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
