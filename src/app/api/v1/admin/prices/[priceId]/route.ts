import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  activatePrice,
  approvePrice,
  rejectPrice,
  retirePrice,
  submitPriceForApproval,
} from "@/modules/commercial/pricing";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ priceId: string }>;
}

export interface AdminPriceActionRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AdminPriceActionRouteDeps = { actor: getActor, db: getDatabase };

const actionSchema = z.object({
  action: z.enum(["submit", "approve", "reject", "activate", "retire"]),
  note: z.string().max(2000).optional(),
});

/** Moves one price through its approval lifecycle. Every action is audited. */
export function createAdminPriceActionRoute(
  deps: AdminPriceActionRouteDeps = defaultDeps,
) {
  async function POST(request: Request, context: RouteContext): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "admin-commercial-write", 30);

      const parsed = actionSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the price action.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const { priceId } = await context.params;
      const db = deps.db();
      const note = parsed.data.note ?? "";

      const price = await (async () => {
        switch (parsed.data.action) {
          case "submit":
            return submitPriceForApproval(db, actor, priceId, note || undefined);
          case "approve":
            return approvePrice(db, actor, priceId, note);
          case "reject":
            return rejectPrice(db, actor, priceId, note);
          case "activate":
            return activatePrice(db, actor, priceId);
          case "retire":
            return retirePrice(db, actor, priceId, note);
        }
      })();

      return jsonOk(
        {
          price: {
            id: price.id,
            status: price.status,
            amountMinor: price.amountMinor,
            currencyCode: price.currencyCode,
            interval: price.interval,
            marketCode: price.marketCode,
            approvedAt: price.approvedAt?.toISOString() ?? null,
            effectiveFrom: price.effectiveFrom?.toISOString() ?? null,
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

const route = createAdminPriceActionRoute();
export const POST = (request: Request, context: RouteContext): Promise<Response> =>
  route.POST(request, context);
