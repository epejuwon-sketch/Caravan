import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { assessOpportunity, listAssessments } from "@/modules/assessment/engine";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const assessSchema = z.object({
  opportunityId: z.uuid(),
  organisationId: z.uuid().optional(),
  profileVersion: z.coerce.number().int().min(1).optional(),
});

export interface AssessmentRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AssessmentRouteDeps = { actor: getActor, db: getDatabase };

export function createAssessmentRoute(deps: AssessmentRouteDeps = defaultDeps) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "assessment-write", 30);

      const parsed = assessSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the assessment request.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }

      const assessment = await assessOpportunity(deps.db(), actor, parsed.data);
      return jsonOk({ assessment }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "assessment-read", 120);
      const url = new URL(request.url);
      const organisationId = url.searchParams.get("organisationId") ?? undefined;
      const limitRaw = url.searchParams.get("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        throw new AppError('"limit" must be a positive integer.', {
          code: "BAD_REQUEST",
        });
      }
      const assessments = await listAssessments(deps.db(), actor, {
        organisationId,
        limit,
      });
      return jsonOk({ assessments }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST, GET };
}

export const POST = (request: Request): Promise<Response> =>
  createAssessmentRoute().POST(request);
export const GET = (request: Request): Promise<Response> =>
  createAssessmentRoute().GET(request);
