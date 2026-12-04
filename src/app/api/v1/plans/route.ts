import { jsonError, jsonOk } from "@/lib/api-response";
import { resolveRequestId } from "@/lib/request-id";
import { toPublicPlan } from "@/modules/commercial/dto";
import { PLANNED_ENTITLEMENTS } from "@/modules/commercial/entitlements/catalog";
import { listPlanCatalogue } from "@/modules/commercial/plans/service";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface PlansRouteDeps {
  readonly db: () => Database;
}

const defaultDeps: PlansRouteDeps = { db: getDatabase };

/**
 * Public plan catalogue.
 *
 * No session is required: what a plan includes and whether a price is an offer
 * is public information. Approval identities and internal notes are not.
 */
export function createPlansRoute(deps: PlansRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      await enforceRateLimit(request, "plans-read", 120);
      const catalogue = await listPlanCatalogue(deps.db());
      return jsonOk(
        {
          plans: catalogue.map((entry) => toPublicPlan(entry)),
          plannedFeatures: PLANNED_ENTITLEMENTS.map((definition) => ({
            key: definition.key,
            label: definition.label,
            description: definition.description,
          })),
          pricingNote:
            "Only prices marked as offers are on sale. Every other figure is a proposal awaiting approval.",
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
  createPlansRoute().GET(request);
