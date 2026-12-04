import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import { profileWriteSchema, validateProfileInput } from "@/modules/profiles/schema";
import { getProfile, saveProfile, type ProfileTarget } from "@/modules/profiles/service";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface ProfileRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: ProfileRouteDeps = { actor: getActor, db: getDatabase };

function targetFromQuery(url: URL): ProfileTarget {
  const ownerType = url.searchParams.get("ownerType") ?? "individual";
  if (ownerType !== "individual" && ownerType !== "organisation") {
    throw new AppError('"ownerType" must be individual or organisation.', {
      code: "BAD_REQUEST",
    });
  }
  const organisationId = url.searchParams.get("organisationId") ?? undefined;
  if (ownerType === "organisation" && !organisationId) {
    throw new AppError('"organisationId" is required for an organisation profile.', {
      code: "BAD_REQUEST",
    });
  }
  return { ownerType, organisationId };
}

export function createProfileRoute(deps: ProfileRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "profile-read", 120);
      const target = targetFromQuery(new URL(request.url));
      const profile = await getProfile(deps.db(), actor, target);
      return jsonOk({ profile }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function write(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "profile-write", 30);

      const parsed = profileWriteSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the highlighted fields and try again.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const invalid = validateProfileInput(parsed.data);
      if (invalid) throw new AppError(invalid, { code: "BAD_REQUEST" });

      const profile = await saveProfile(deps.db(), actor, parsed.data);
      return jsonOk({ profile }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, PUT: write, PATCH: write };
}

export const GET = (request: Request): Promise<Response> =>
  createProfileRoute().GET(request);
export const PUT = (request: Request): Promise<Response> =>
  createProfileRoute().PUT(request);
export const PATCH = (request: Request): Promise<Response> =>
  createProfileRoute().PATCH(request);
