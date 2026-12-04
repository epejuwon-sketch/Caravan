import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { clearReadinessClaims, setReadinessClaim } from "@/modules/readiness/service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const claimSchema = z.object({
  organisationId: z.uuid().optional(),
  requirementCode: z
    .string()
    .min(3)
    .max(60)
    .regex(/^[a-z][a-z0-9_.-]*$/),
  status: z.enum(["provided", "not_applicable"]),
  note: z.string().trim().min(1).max(500).optional(),
});

export interface ReadinessClaimRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ReadinessClaimRouteDeps = { actor: getActor, db: getDatabase };

export function createReadinessClaimRoute(deps: ReadinessClaimRouteDeps = defaultDeps) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "readiness-write", 60);

      const parsed = claimSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the readiness claim.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      await setReadinessClaim(deps.db(), actor, parsed.data);
      return jsonOk({ recorded: true }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function DELETE(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "readiness-write", 30);
      const url = new URL(request.url);
      const organisationId = url.searchParams.get("organisationId") ?? undefined;
      await clearReadinessClaims(deps.db(), actor, { organisationId });
      return jsonOk({ cleared: true }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { POST, DELETE };
}

export const POST = (request: Request): Promise<Response> =>
  createReadinessClaimRoute().POST(request);
export const DELETE = (request: Request): Promise<Response> =>
  createReadinessClaimRoute().DELETE(request);
