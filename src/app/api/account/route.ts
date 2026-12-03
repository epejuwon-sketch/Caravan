import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import {
  getAccountOverview,
  updateAccountProfile,
  type AccountOverview,
  type UpdatedProfile,
} from "@/modules/accounts/service";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { fieldErrorsOf, profileUpdateSchema } from "@/modules/auth/validation";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AccountRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AccountRouteDeps = { actor: getActor, db: getDatabase };

export function createAccountRoute(deps: AccountRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      const overview: AccountOverview = await getAccountOverview(deps.db(), actor);
      return jsonOk(overview, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function PATCH(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);

      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });

      const parsed = profileUpdateSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the highlighted fields and try again.", {
          code: "BAD_REQUEST",
          details: { fields: fieldErrorsOf(parsed.error) },
        });
      }

      const updated: UpdatedProfile = await updateAccountProfile(
        deps.db(),
        actor,
        parsed.data,
      );
      return jsonOk(updated, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, PATCH };
}

export const GET = (request: Request): Promise<Response> =>
  createAccountRoute().GET(request);
export const PATCH = (request: Request): Promise<Response> =>
  createAccountRoute().PATCH(request);
