import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { submitApplication } from "@/modules/applications/service";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface SubmitRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: SubmitRouteDeps = { actor: getActor, db: getDatabase };

const schema = z.object({
  reference: z.string().trim().min(1).max(120).optional(),
  /** The applicant must state that they submitted; there is no implied submit. */
  confirmed: z.literal(true),
});

export function createSubmitRoute(deps: SubmitRouteDeps = defaultDeps) {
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
      await enforceRateLimit(request, "application-submit", 20);

      const parsed = schema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError(
          "Confirm that you submitted this application to the funder before recording it.",
          { code: "BAD_REQUEST", details: { fields: parsed.error.issues } },
        );
      }

      const { applicationId } = await context.params;
      const application = await submitApplication(deps.db(), actor, {
        applicationId,
        reference: parsed.data.reference ?? null,
      });
      return jsonOk({ application }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST };
}

const route = createSubmitRoute();
export const POST = (
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> => route.POST(request, context);
