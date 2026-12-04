import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { createInvitation, listInvitations } from "@/modules/organisations/invitations";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface InvitationsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: InvitationsRouteDeps = { actor: getActor, db: getDatabase };

const createSchema = z.object({
  email: z.string().min(3).max(320),
  role: z.enum(["administrator", "member", "viewer"]),
  expiresInDays: z.number().int().min(1).max(30).optional(),
});

export function createInvitationsRoute(deps: InvitationsRouteDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "invitations-read", 120);
      const { organisationId } = await context.params;
      const invitations = await listInvitations(deps.db(), actor, organisationId);
      return jsonOk({ invitations }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "invitations-write", 10);

      const parsed = createSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the invitation details.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const { organisationId } = await context.params;
      const created = await createInvitation(deps.db(), actor, {
        organisationId,
        email: parsed.data.email,
        role: parsed.data.role,
        expiresInDays: parsed.data.expiresInDays,
      });
      return jsonOk({ invitation: created }, requestId, { status: 201 });
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createInvitationsRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.GET(request, context);
export const POST = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.POST(request, context);
