import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  getApplicationForReview,
  recordReviewDecision,
  reviewAward,
} from "@/modules/applications/review";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ApplicationReviewDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ApplicationReviewDeps = { actor: getActor, db: getDatabase };

const decisionSchema = z.object({
  decision: z.enum([
    "acknowledge",
    "start_review",
    "request_information",
    "invite_interview",
    "record_offer",
    "record_award",
    "reject",
    "close",
  ]),
  reason: z.string().trim().min(3).max(2000),
});

const awardReviewSchema = z.object({
  action: z.literal("review_award"),
  evidenceNote: z.string().trim().min(1).max(4000),
});

const bodySchema = z.union([decisionSchema, awardReviewSchema]);

export function createApplicationReviewRoute(deps: ApplicationReviewDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ applicationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "application-review", 120);
      const { applicationId } = await context.params;
      const application = await getApplicationForReview(deps.db(), actor, applicationId);
      return jsonOk({ application }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(
    request: Request,
    context: { params: Promise<{ applicationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "application-review", 60);

      const parsed = bodySchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the review decision.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }

      const { applicationId } = await context.params;
      if ("action" in parsed.data) {
        await reviewAward(deps.db(), actor, {
          applicationId,
          evidenceNote: parsed.data.evidenceNote,
        });
        return jsonOk({ reviewed: true }, requestId);
      }

      const result = await recordReviewDecision(deps.db(), actor, {
        applicationId,
        decision: parsed.data.decision,
        reason: parsed.data.reason,
      });
      return jsonOk({ application: result }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createApplicationReviewRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> => route.GET(request, context);
export const POST = (
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> => route.POST(request, context);
