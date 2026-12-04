import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import { seedCommercialCatalogue } from "@/modules/commercial/plans/service";
import type { PaymentProviderAdapter } from "@/modules/commercial/providers/types";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import * as repo from "@/modules/database/repositories";
import { BASE_REVIEWER_PERMISSIONS } from "@/modules/review/permissions";

import { actorFor, makeReviewer, truncateRegistry } from "./registry-helpers";
import { makeReviewerAccount } from "./review-helpers";

export const SYSTEM = systemContext("admin_console");

export async function truncateCommercial(): Promise<void> {
  await getSqlClient().unsafe(`truncate table
    payment_events,
    invoice_line_items,
    invoices,
    usage_events,
    subscription_events,
    subscriptions,
    plan_entitlements,
    plan_prices,
    plan_versions,
    plans
    cascade`);
  await truncateRegistry();
}

export async function seedPlans(): Promise<void> {
  await seedCommercialCatalogue(getDatabase());
}

export interface CommercialManager {
  readonly id: string;
  readonly actor: Actor;
}

/** A reviewer who also holds `commercial.manage`. */
export async function makeCommercialManager(
  email = "commercial@example.com",
): Promise<CommercialManager> {
  const account = await makeReviewerAccount(email, [
    ...BASE_REVIEWER_PERMISSIONS,
    "commercial.manage",
  ]);
  return { id: account.id, actor: account.actor };
}

export async function makeUserActor(
  email: string,
): Promise<{ id: string; actor: Actor }> {
  const id = await makeReviewer(email);
  return { id, actor: actorFor(id) };
}

/** Makes a proposed plan purchasable, which seeding deliberately never does. */
export async function activatePlan(slug: string): Promise<void> {
  await getSqlClient().unsafe(`update plans set status = 'active' where slug = $1`, [
    slug,
  ]);
  await getSqlClient().unsafe(
    `update plan_versions set status = 'active', effective_from = coalesce(effective_from, now())
     where plan_id = (select id from plans where slug = $1)`,
    [slug],
  );
}

export async function planVersionId(slug: string): Promise<string> {
  const rows = await getSqlClient().unsafe<{ id: string }[]>(
    `select pv.id from plan_versions pv
     join plans p on p.id = pv.plan_id
     where p.slug = $1 order by pv.version desc limit 1`,
    [slug],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No plan version for ${slug}`);
  return id;
}

export async function priceIdFor(slug: string, currency = "NGN", interval = "monthly") {
  const rows = await getSqlClient().unsafe<{ id: string }[]>(
    `select pp.id from plan_prices pp
     join plan_versions pv on pv.id = pp.plan_version_id
     join plans p on p.id = pv.plan_id
     where p.slug = $1 and pp.currency_code = $2 and pp.interval = $3
     order by pp.created_at desc limit 1`,
    [slug, currency, interval],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No price for ${slug} ${currency} ${interval}`);
  return id;
}

export function fakeAdapter(
  overrides: Partial<PaymentProviderAdapter> = {},
): PaymentProviderAdapter {
  return {
    id: "paystack",
    mode: "TEST",
    configured: true,
    createCheckout: async (request) => ({
      provider: "paystack",
      reference: request.reference,
      authorizationUrl: `https://checkout.test/${request.reference}`,
      mode: "test",
    }),
    verifyWebhookSignature: () => true,
    parseWebhook: () => ({
      provider: "paystack",
      providerEventId: "fake:1",
      rawType: "charge.success",
      type: "payment_succeeded",
      reference: null,
      amountMinor: null,
      currencyCode: null,
    }),
    ...overrides,
  };
}

export async function makeOrganisation(legalName = "Caravan Test Ltd"): Promise<string> {
  const organisation = await repo.createOrganisation(getDatabase(), SYSTEM, {
    legalName,
    organisationTypeSlug: "startup",
    countryCode: "NG",
  });
  return organisation.id;
}

export async function addMember(
  organisationId: string,
  userId: string,
  role: "owner" | "administrator" | "member" | "viewer" = "member",
): Promise<void> {
  await repo.addMembership(getDatabase(), SYSTEM, {
    organisationId,
    userId,
    role,
    status: "active",
  });
}

export async function countRows(table: string): Promise<number> {
  const rows = await getSqlClient().unsafe<{ count: string }[]>(
    `select count(*)::text as count from ${table}`,
  );
  return Number(rows[0]?.count ?? 0);
}
