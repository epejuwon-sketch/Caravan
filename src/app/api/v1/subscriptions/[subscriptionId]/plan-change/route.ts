import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  describeSubscription,
  schedulePlanChange,
} from "@/modules/commercial/subscriptions";
import { getDatabase, type Database } from "@/modules/database/client";
import { billingInterval } from "@/modules/database/schema";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ subscriptionId: string }>;
}

export interface PlanChangeRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: PlanChangeRouteDeps = { actor: getActor, db: getDatabase };

const changeSchema = z.object({
  planSlug: z.string().min(1).max(60),
  interval: z.enum(billingInterval.enumValues),
  currencyCode: z.string().length(3),
  marketCode: z.string().min(2).max(16).optional(),
  reason: z.string().min(10).max(500),
});

/**
 * Schedules a plan change at the renewal boundary. No proration is calculated
 * and no amount is charged now.
 */
export function createPlanChangeRoute(deps: PlanChangeRouteDeps = defaultDeps) {
  async function POST(request: Request, context: RouteContext): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "subscriptions-write", 20);

      const parsed = changeSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the plan change request.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const { subscriptionId } = await context.params;
      const db = deps.db();
      const subscription = await schedulePlanChange(db, actor, subscriptionId, {
        planSlug: parsed.data.planSlug,
        interval: parsed.data.interval,
        currencyCode: parsed.data.currencyCode,
        ...(parsed.data.marketCode === undefined
          ? {}
          : { marketCode: parsed.data.marketCode }),
        reason: parsed.data.reason,
      });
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

const route = createPlanChangeRoute();
export const POST = (request: Request, context: RouteContext): Promise<Response> =>
  route.POST(request, context);
