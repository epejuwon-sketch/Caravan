import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertSameOrigin } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import {
  acceptInvitation,
  describeInvitationToken,
} from "@/modules/organisations/invitations";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AcceptInvitationDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AcceptInvitationDeps = { actor: getActor, db: getDatabase };

export function createAcceptInvitationRoute(deps: AcceptInvitationDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ token: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      await enforceRateLimit(request, "invitation-accept", 30);
      const { token } = await context.params;
      const invitation = await describeInvitationToken(deps.db(), token);
      if (!invitation) {
        throw new AppError("That invitation link is not valid.", { code: "NOT_FOUND" });
      }
      return jsonOk({ invitation }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(
    request: Request,
    context: { params: Promise<{ token: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor)
        throw new AppError("Sign in to accept an invitation.", {
          code: "UNAUTHORIZED",
        });
      await enforceRateLimit(request, "invitation-accept", 10);
      const { token } = await context.params;
      const accepted = await acceptInvitation(deps.db(), actor, token);
      return jsonOk({ accepted }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createAcceptInvitationRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> => route.GET(request, context);
export const POST = (
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> => route.POST(request, context);
