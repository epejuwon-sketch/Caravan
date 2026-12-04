import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import {
  describeSubscription,
  getSubscription,
  listSubscriptionEvents,
} from "@/modules/commercial/subscriptions";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ subscriptionId: string }>;
}

export interface SubscriptionRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: SubscriptionRouteDeps = { actor: getActor, db: getDatabase };

export function createSubscriptionRoute(deps: SubscriptionRouteDeps = defaultDeps) {
  async function GET(request: Request, context: RouteContext): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "subscriptions-read", 120);
      const { subscriptionId } = await context.params;
      const organisationId =
        new URL(request.url).searchParams.get("organisationId") ?? undefined;

      const db = deps.db();
      const subscription = await getSubscription(db, actor, subscriptionId, {
        organisationId,
      });
      const events = await listSubscriptionEvents(db, subscription.id);
      return jsonOk(
        {
          subscription: await describeSubscription(db, subscription),
          history: events.map((event) => ({
            kind: event.kind,
            fromStatus: event.fromStatus,
            toStatus: event.toStatus,
            reason: event.reason,
            createdAt: event.createdAt.toISOString(),
          })),
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }
  return { GET };
}

const route = createSubscriptionRoute();
export const GET = (request: Request, context: RouteContext): Promise<Response> =>
  route.GET(request, context);
