import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { listAccountDocuments } from "@/modules/accounts/service";
import { getActor, type Actor } from "@/modules/auth/actor";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AccountListDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

export function createAccountDocumentsRoute(deps: AccountListDeps) {
  return {
    async GET(request: Request): Promise<Response> {
      const requestId = resolveRequestId(request);
      try {
        const actor = await deps.actor();
        if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
        return jsonOk(
          { documents: await listAccountDocuments(deps.db(), actor) },
          requestId,
        );
      } catch (error) {
        return jsonError(error, requestId);
      }
    },
  };
}

export const GET = (request: Request): Promise<Response> =>
  createAccountDocumentsRoute({ actor: getActor, db: getDatabase }).GET(request);
