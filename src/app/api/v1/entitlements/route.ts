import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { describeSubscription } from "@/modules/commercial/subscriptions";
import { getEntitlementSnapshot } from "@/modules/commercial/entitlements/service";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface EntitlementsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: EntitlementsRouteDeps = { actor: getActor, db: getDatabase };

/**
 * What this account may do, and why. The same evaluation enforces every write,
 * so a client cannot see a limit that the server does not apply.
 */
export function createEntitlementsRoute(deps: EntitlementsRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "entitlements-read", 120);
      const organisationId =
        new URL(request.url).searchParams.get("organisationId") ?? undefined;

      const db = deps.db();
      const snapshot = await getEntitlementSnapshot(db, actor, { organisationId });
      return jsonOk(
        {
          access: snapshot.access,
          plan: snapshot.plan,
          warnings: snapshot.warnings,
          decisions: snapshot.decisions,
          subscription: snapshot.subscription
            ? await describeSubscription(db, snapshot.subscription)
            : null,
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }
  return { GET };
}

export const GET = (request: Request): Promise<Response> =>
  createEntitlementsRoute().GET(request);
