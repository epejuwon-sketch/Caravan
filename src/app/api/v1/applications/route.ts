import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { createApplication, listApplications } from "@/modules/applications/service";
import { requireEntitlement } from "@/modules/commercial/entitlements/service";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ApplicationsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ApplicationsRouteDeps = { actor: getActor, db: getDatabase };

const createSchema = z.object({
  opportunityId: z.uuid(),
  organisationId: z.uuid().optional(),
});

export function createApplicationsRoute(deps: ApplicationsRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "applications-read", 120);
      const organisationId =
        new URL(request.url).searchParams.get("organisationId") ?? undefined;
      const applications = await listApplications(deps.db(), actor, { organisationId });
      return jsonOk({ applications }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "applications-write", 30);

      const parsed = createSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the application details.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }

      await requireEntitlement(deps.db(), actor, "applications.active", {
        ...(parsed.data.organisationId === undefined
          ? {}
          : { organisationId: parsed.data.organisationId }),
      });
      const application = await createApplication(deps.db(), actor, parsed.data);
      return jsonOk({ application }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createApplicationsRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
export const POST = (request: Request): Promise<Response> => route.POST(request);
