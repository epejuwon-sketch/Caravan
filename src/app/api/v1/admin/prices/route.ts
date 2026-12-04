import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { createPriceDraft } from "@/modules/commercial/pricing";
import { getDatabase, type Database } from "@/modules/database/client";
import { billingInterval } from "@/modules/database/schema";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AdminPricesRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AdminPricesRouteDeps = { actor: getActor, db: getDatabase };

const createSchema = z.object({
  planVersionId: z.uuid(),
  currencyCode: z.string().length(3),
  interval: z.enum(billingInterval.enumValues),
  amountMinor: z.number().int().nonnegative(),
  marketCode: z.string().min(2).max(16).optional(),
  isContract: z.boolean().optional(),
  notes: z.string().max(2000).optional(),
});

export function createAdminPricesRoute(deps: AdminPricesRouteDeps = defaultDeps) {
  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "admin-commercial-write", 30);

      const parsed = createSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the price draft.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const price = await createPriceDraft(deps.db(), actor, {
        planVersionId: parsed.data.planVersionId,
        currencyCode: parsed.data.currencyCode,
        interval: parsed.data.interval,
        amountMinor: parsed.data.amountMinor,
        ...(parsed.data.marketCode === undefined
          ? {}
          : { marketCode: parsed.data.marketCode }),
        ...(parsed.data.isContract === undefined
          ? {}
          : { isContract: parsed.data.isContract }),
        ...(parsed.data.notes === undefined ? {} : { notes: parsed.data.notes }),
      });
      return jsonOk(
        {
          price: {
            id: price.id,
            status: price.status,
            currencyCode: price.currencyCode,
            interval: price.interval,
            amountMinor: price.amountMinor,
            marketCode: price.marketCode,
          },
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }
  return { POST };
}

const route = createAdminPricesRoute();
export const POST = (request: Request): Promise<Response> => route.POST(request);
