import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { resendInvitation, revokeInvitation } from "@/modules/organisations/invitations";

import { enforceRateLimit } from "../../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface InvitationRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: InvitationRouteDeps = { actor: getActor, db: getDatabase };

export function createInvitationRoute(deps: InvitationRouteDeps = defaultDeps) {
  async function DELETE(
    request: Request,
    context: { params: Promise<{ organisationId: string; invitationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "invitations-write", 20);
      const { invitationId } = await context.params;
      const invitation = await revokeInvitation(deps.db(), actor, invitationId);
      return jsonOk({ invitation }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(
    request: Request,
    context: { params: Promise<{ organisationId: string; invitationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "invitations-write", 10);
      const { invitationId } = await context.params;
      const resent = await resendInvitation(deps.db(), actor, invitationId);
      return jsonOk({ invitation: resent }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { DELETE, POST };
}

const route = createInvitationRoute();
export const DELETE = (
  request: Request,
  context: { params: Promise<{ organisationId: string; invitationId: string }> },
): Promise<Response> => route.DELETE(request, context);
export const POST = (
  request: Request,
  context: { params: Promise<{ organisationId: string; invitationId: string }> },
): Promise<Response> => route.POST(request, context);
