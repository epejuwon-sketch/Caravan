import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  describeSubscription,
  grantComplimentarySubscription,
  reinstateSubscription,
  revokeComplimentarySubscription,
  suspendSubscription,
} from "@/modules/commercial/subscriptions";
import { getDatabase, type Database } from "@/modules/database/client";
import { billingInterval } from "@/modules/database/schema";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AdminSubscriptionsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AdminSubscriptionsRouteDeps = { actor: getActor, db: getDatabase };

const grantSchema = z.object({
  action: z.literal("grant"),
  planSlug: z.string().min(1).max(60),
  interval: z.enum(billingInterval.enumValues),
  currencyCode: z.string().length(3),
  reason: z.string().min(10).max(500),
  userId: z.uuid().optional(),
  organisationId: z.uuid().optional(),
});

const manageSchema = z.object({
  action: z.enum(["suspend", "reinstate", "revoke"]),
  subscriptionId: z.uuid(),
  reason: z.string().min(10).max(500),
});

const bodySchema = z.union([grantSchema, manageSchema]);

/**
 * Operator actions on subscriptions.
 *
 * A complimentary grant is the only way to give paid features without money,
 * and it needs a named manager, a written reason and an audit trail. Suspension
 * and revocation are equally explicit; nothing here can create a payment.
 */
export function createAdminSubscriptionsRoute(
  deps: AdminSubscriptionsRouteDeps = defaultDeps,
) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "admin-commercial-write", 30);

      const parsed = bodySchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the subscription action.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const db = deps.db();

      if (parsed.data.action === "grant") {
        if (parsed.data.userId && parsed.data.organisationId) {
          throw new AppError("Grant to a person or an organisation, not both.", {
            code: "BAD_REQUEST",
          });
        }
        const subscription = await grantComplimentarySubscription(db, actor, {
          planSlug: parsed.data.planSlug,
          interval: parsed.data.interval,
          currencyCode: parsed.data.currencyCode,
          reason: parsed.data.reason,
          ...(parsed.data.userId === undefined
            ? {}
            : { targetUserId: parsed.data.userId }),
          ...(parsed.data.organisationId === undefined
            ? {}
            : { organisationId: parsed.data.organisationId }),
        });
        return jsonOk(
          { subscription: await describeSubscription(db, subscription) },
          requestId,
        );
      }

      const action = parsed.data;
      const subscription =
        action.action === "suspend"
          ? await suspendSubscription(db, actor, action.subscriptionId, action.reason)
          : action.action === "reinstate"
            ? await reinstateSubscription(db, actor, action.subscriptionId, action.reason)
            : await revokeComplimentarySubscription(
                db,
                actor,
                action.subscriptionId,
                action.reason,
              );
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

const route = createAdminSubscriptionsRoute();
export const POST = (request: Request): Promise<Response> => route.POST(request);
