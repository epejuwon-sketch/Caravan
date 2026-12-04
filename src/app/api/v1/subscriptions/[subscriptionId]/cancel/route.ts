import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  describeSubscription,
  requestCancellation,
  reverseCancellation,
} from "@/modules/commercial/subscriptions";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ subscriptionId: string }>;
}

export interface CancelRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: CancelRouteDeps = { actor: getActor, db: getDatabase };

const cancelSchema = z.object({
  reason: z.string().min(10).max(500),
  reverse: z.boolean().optional(),
});

/**
 * Requests cancellation at the end of the paid period. Access continues until
 * then, because no provider refund or immediate termination workflow exists.
 */
export function createCancelRoute(deps: CancelRouteDeps = defaultDeps) {
  async function POST(request: Request, context: RouteContext): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "subscriptions-write", 20);

      const parsed = cancelSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the cancellation request.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const { subscriptionId } = await context.params;
      const db = deps.db();
      const subscription = parsed.data.reverse
        ? await reverseCancellation(db, actor, subscriptionId)
        : await requestCancellation(db, actor, subscriptionId, parsed.data.reason);
      return jsonOk(
        { subscription: await describeSubscription(db, subscription) },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }
  return { POST };
}

const route = createCancelRoute();
export const POST = (request: Request, context: RouteContext): Promise<Response> =>
  route.POST(request, context);
