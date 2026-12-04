import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { resolveBillingSubject } from "@/modules/commercial/access";
import { toInvoiceView } from "@/modules/commercial/dto";
import { resolveEntitlements } from "@/modules/commercial/entitlements/service";
import { listInvoicesForSubject } from "@/modules/commercial/billing/invoices";
import {
  describeSubscription,
  listSubscriptionsForSubject,
} from "@/modules/commercial/subscriptions";
import { getDatabase, type Database } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ organisationId: string }>;
}

export interface OrganisationBillingRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: OrganisationBillingRouteDeps = { actor: getActor, db: getDatabase };

/**
 * Organisation billing.
 *
 * Requires `organisation:billing_view`, which only the owner and administrators
 * hold. A member or viewer is refused with the same response as a non-member, so
 * organisation ids cannot be probed for billing data.
 */
export function createOrganisationBillingRoute(
  deps: OrganisationBillingRouteDeps = defaultDeps,
) {
  async function GET(request: Request, context: RouteContext): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-billing-read", 60);

      const { organisationId } = await context.params;
      const db = deps.db();
      const subject = await resolveBillingSubject(db, actor, { organisationId });
      const resolved = await resolveEntitlements(db, subject);
      const [subscriptions, invoices] = await Promise.all([
        listSubscriptionsForSubject(db, subject),
        listInvoicesForSubject(db, subject),
      ]);

      return jsonOk(
        {
          organisationId,
          access: resolved.snapshot.access,
          plan: resolved.snapshot.plan,
          warnings: resolved.snapshot.warnings,
          decisions: resolved.snapshot.decisions,
          subscriptions: await Promise.all(
            subscriptions.map((subscription) => describeSubscription(db, subscription)),
          ),
          invoices: invoices.map((invoice) => toInvoiceView(invoice)),
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }
  return { GET };
}

const route = createOrganisationBillingRoute();
export const GET = (request: Request, context: RouteContext): Promise<Response> =>
  route.GET(request, context);
