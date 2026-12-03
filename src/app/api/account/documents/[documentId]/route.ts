import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { requireDocumentAccess } from "@/modules/authz/resources";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface DocumentRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

/**
 * Single-document metadata. Ownership is checked against the session actor, so
 * a valid id from another account returns 404, exactly like a missing record.
 */
export function createAccountDocumentRoute(deps: DocumentRouteDeps) {
  return {
    async GET(request: Request, documentId: string): Promise<Response> {
      const requestId = resolveRequestId(request);
      try {
        const actor = await deps.actor();
        if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
        const document = await requireDocumentAccess(deps.db(), actor, documentId);
        return jsonOk({ id: document.id, displayName: document.displayName }, requestId);
      } catch (error) {
        return jsonError(error, requestId);
      }
    },
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const { documentId } = await context.params;
  return createAccountDocumentRoute({ actor: getActor, db: getDatabase }).GET(
    request,
    documentId,
  );
}
