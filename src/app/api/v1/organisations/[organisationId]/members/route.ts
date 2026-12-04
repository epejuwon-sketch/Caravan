import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  changeMemberRole,
  listOrganisationMembers,
  removeMember,
} from "@/modules/authz/organisation";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface MembersRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: MembersRouteDeps = { actor: getActor, db: getDatabase };

const roleSchema = z.object({
  targetUserId: z.uuid(),
  role: z.enum(["administrator", "member", "viewer"]),
});

const removeSchema = z.object({ targetUserId: z.uuid() });

export function createMembersRoute(deps: MembersRouteDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-members-read", 120);
      const { organisationId } = await context.params;
      const members = await listOrganisationMembers(deps.db(), actor, organisationId);
      return jsonOk({ members }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function PATCH(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-members-write", 30);

      const parsed = roleSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Choose a valid role.", { code: "BAD_REQUEST" });
      }
      const { organisationId } = await context.params;
      const member = await changeMemberRole(deps.db(), actor, {
        organisationId,
        targetUserId: parsed.data.targetUserId,
        role: parsed.data.role,
      });
      return jsonOk({ member }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function DELETE(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-members-write", 30);

      const parsed = removeSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Choose a member to remove.", { code: "BAD_REQUEST" });
      }
      const { organisationId } = await context.params;
      await removeMember(deps.db(), actor, {
        organisationId,
        targetUserId: parsed.data.targetUserId,
      });
      return jsonOk({ removed: true }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, PATCH, DELETE };
}

const route = createMembersRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.GET(request, context);
export const PATCH = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.PATCH(request, context);
export const DELETE = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.DELETE(request, context);
