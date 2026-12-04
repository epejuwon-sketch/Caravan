import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { requireEntitlement } from "@/modules/commercial/entitlements/service";
import { assessReadiness, listReadinessAssessments } from "@/modules/readiness/service";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const assessSchema = z.object({
  organisationId: z.uuid().optional(),
  opportunityId: z.uuid().optional(),
});

export interface ReadinessRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ReadinessRouteDeps = { actor: getActor, db: getDatabase };

export function createReadinessRoute(deps: ReadinessRouteDeps = defaultDeps) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "readiness-write", 30);

      const parsed = assessSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the readiness request.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }

      await requireEntitlement(deps.db(), actor, "readiness.assessments", {
        ...(parsed.data.organisationId === undefined
          ? {}
          : { organisationId: parsed.data.organisationId }),
      });
      const assessment = await assessReadiness(deps.db(), actor, parsed.data);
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
      await enforceRateLimit(request, "readiness-read", 120);
      const url = new URL(request.url);
      const organisationId = url.searchParams.get("organisationId") ?? undefined;
      const assessments = await listReadinessAssessments(deps.db(), actor, {
        organisationId,
      });
      return jsonOk({ assessments }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST, GET };
}

export const POST = (request: Request): Promise<Response> =>
  createReadinessRoute().POST(request);
export const GET = (request: Request): Promise<Response> =>
  createReadinessRoute().GET(request);
