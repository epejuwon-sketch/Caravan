import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { recordReadinessClaimDecision } from "@/modules/readiness/review";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ReadinessDecisionDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ReadinessDecisionDeps = { actor: getActor, db: getDatabase };

const decisionSchema = z.object({
  decision: z.enum(["approved", "rejected", "clarification_requested"]),
  note: z.string().min(10).max(2000),
});

export function createReadinessDecisionRoute(deps: ReadinessDecisionDeps = defaultDeps) {
  async function POST(
    request: Request,
    context: { params: Promise<{ claimId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "readiness-review", 30);

      const parsed = decisionSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the decision.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const { claimId } = await context.params;
      const decision = await recordReadinessClaimDecision(deps.db(), actor, {
        claimId,
        decision: parsed.data.decision,
        note: parsed.data.note,
      });
      return jsonOk({ decision }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST };
}

const route = createReadinessDecisionRoute();
export const POST = (
  request: Request,
  context: { params: Promise<{ claimId: string }> },
): Promise<Response> => route.POST(request, context);
