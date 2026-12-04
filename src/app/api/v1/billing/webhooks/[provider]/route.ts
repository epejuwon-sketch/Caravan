import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { handlePaymentWebhook } from "@/modules/commercial/billing/webhooks";
import { isPaymentProviderKey } from "@/modules/commercial/providers";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ provider: string }>;
}

export interface WebhookRouteDeps {
  readonly db: () => Database;
}

const defaultDeps: WebhookRouteDeps = { db: getDatabase };

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Provider webhook endpoint.
 *
 * There is no session: the signature is the authentication. The raw body is
 * read exactly as sent, because re-serialising JSON would invalidate a HMAC.
 */
export function createWebhookRoute(deps: WebhookRouteDeps = defaultDeps) {
  async function POST(request: Request, context: RouteContext): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      await enforceRateLimit(request, "billing-webhook", 300);
      const { provider } = await context.params;
      if (!isPaymentProviderKey(provider)) {
        throw new AppError("Unknown payment provider.", { code: "NOT_FOUND" });
      }

      const rawBody = await request.text();
      if (rawBody.length === 0 || rawBody.length > MAX_BODY_BYTES) {
        throw new AppError("The webhook body is missing or too large.", {
          code: "BAD_REQUEST",
          status: 413,
        });
      }

      const result = await handlePaymentWebhook(
        deps.db(),
        provider,
        rawBody,
        request.headers,
      );
      return jsonOk({ received: true, status: result.status }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }
  return { POST };
}

const route = createWebhookRoute();
export const POST = (request: Request, context: RouteContext): Promise<Response> =>
  route.POST(request, context);
