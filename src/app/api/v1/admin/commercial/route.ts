import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { requireCommercialManager } from "@/modules/commercial/access";
import { toPublicPlan } from "@/modules/commercial/dto";
import { listPlanCatalogue } from "@/modules/commercial/plans/service";
import { listPricesPendingApproval } from "@/modules/commercial/pricing";
import { providerConfiguration } from "@/modules/commercial/providers";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface AdminCommercialRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: AdminCommercialRouteDeps = { actor: getActor, db: getDatabase };

/**
 * Commercial overview for an operator holding `commercial.manage`.
 *
 * Shows what is proposed, what is pending approval and whether a provider is
 * configured. It never returns a key, and it never approves anything.
 */
export function createAdminCommercialRoute(deps: AdminCommercialRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "admin-commercial-read", 60);
      const db = deps.db();
      await requireCommercialManager(db, actor);

      const [catalogue, pending] = await Promise.all([
        listPlanCatalogue(db),
        listPricesPendingApproval(db),
      ]);

      return jsonOk(
        {
          plans: catalogue.map((entry) => toPublicPlan(entry)),
          pendingPrices: pending.map((price) => ({
            id: price.id,
            planVersionId: price.planVersionId,
            currencyCode: price.currencyCode,
            interval: price.interval,
            amountMinor: price.amountMinor,
            marketCode: price.marketCode,
            submittedAt: price.submittedAt?.toISOString() ?? null,
          })),
          providers: providerConfiguration(),
          approvalPolicy: {
            separationOfDuties: true,
            note: "A price must be submitted by one manager and approved by another.",
          },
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
  createAdminCommercialRoute().GET(request);
