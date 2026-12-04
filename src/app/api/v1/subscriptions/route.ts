import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  describeSubscription,
  listSubscriptions,
  startCheckout,
} from "@/modules/commercial/subscriptions";
import { getDatabase, type Database } from "@/modules/database/client";
import { billingInterval } from "@/modules/database/schema";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface SubscriptionsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: SubscriptionsRouteDeps = { actor: getActor, db: getDatabase };

const checkoutSchema = z.object({
  planSlug: z.string().min(1).max(60),
  interval: z.enum(billingInterval.enumValues),
  currencyCode: z.string().length(3),
  marketCode: z.string().min(2).max(16).optional(),
  provider: z.enum(["paystack", "flutterwave"]).optional(),
  organisationId: z.uuid().optional(),
});

export function createSubscriptionsRoute(deps: SubscriptionsRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "subscriptions-read", 120);
      const organisationId =
        new URL(request.url).searchParams.get("organisationId") ?? undefined;
      const db = deps.db();
      const subscriptions = await listSubscriptions(db, actor, { organisationId });
      return jsonOk(
        {
          subscriptions: await Promise.all(
            subscriptions.map((subscription) => describeSubscription(db, subscription)),
          ),
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  /**
   * Starts a test-mode checkout. This never activates a subscription: only a
   * verified provider event can do that.
   */
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "subscriptions-write", 20);

      const parsed = checkoutSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the subscription request.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const db = deps.db();
      const result = await startCheckout(db, actor, {
        planSlug: parsed.data.planSlug,
        interval: parsed.data.interval,
        currencyCode: parsed.data.currencyCode,
        ...(parsed.data.marketCode === undefined
          ? {}
          : { marketCode: parsed.data.marketCode }),
        ...(parsed.data.provider === undefined ? {} : { provider: parsed.data.provider }),
        ...(parsed.data.organisationId === undefined
          ? {}
          : { organisationId: parsed.data.organisationId }),
      });
      return jsonOk(
        {
          checkoutUrl: result.checkoutUrl,
          mode: result.mode,
          provider: result.provider,
          subscription: await describeSubscription(db, result.subscription),
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createSubscriptionsRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
export const POST = (request: Request): Promise<Response> => route.POST(request);
