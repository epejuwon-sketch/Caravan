import { describe, expect, it } from "vitest";

import { createAdminCommercialRoute } from "@/app/api/v1/admin/commercial/route";
import { createAdminPriceActionRoute } from "@/app/api/v1/admin/prices/[priceId]/route";
import { createAdminPricesRoute } from "@/app/api/v1/admin/prices/route";
import { createAdminSubscriptionsRoute } from "@/app/api/v1/admin/subscriptions/route";
import { createWebhookRoute } from "@/app/api/v1/billing/webhooks/[provider]/route";
import { createEntitlementsRoute } from "@/app/api/v1/entitlements/route";
import { createOrganisationBillingRoute } from "@/app/api/v1/organisation/[organisationId]/billing/route";
import { createCancelRoute } from "@/app/api/v1/subscriptions/[subscriptionId]/cancel/route";
import { createPlanChangeRoute } from "@/app/api/v1/subscriptions/[subscriptionId]/plan-change/route";
import { createSubscriptionsRoute } from "@/app/api/v1/subscriptions/route";
import { createUsageRoute } from "@/app/api/v1/usage/route";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";

type FailureBody = { ok: boolean; error: { code: string; message: string } };

const UNREACHABLE_DB = (() => {
  throw new Error("The database must not be reached before authorisation.");
}) as unknown as () => Database;

const NO_ACTOR = async () => null;

const ACTOR: () => Promise<Actor> = async () => ({
  userId: "11111111-1111-4111-8111-111111111111",
  email: "customer@example.com",
  displayName: null,
  status: "active",
  emailVerified: true,
  sessionId: "22222222-2222-4222-8222-222222222222",
  sessionExpiresAt: new Date(Date.now() + 60_000),
});

const SUBSCRIPTION_PARAMS = {
  params: Promise.resolve({ subscriptionId: "33333333-3333-4333-8333-333333333333" }),
};
const PRICE_PARAMS = {
  params: Promise.resolve({ priceId: "44444444-4444-4444-8444-444444444444" }),
};
const ORG_PARAMS = {
  params: Promise.resolve({ organisationId: "55555555-5555-4555-8555-555555555555" }),
};
const WEBHOOK_PARAMS = { params: Promise.resolve({ provider: "paystack" }) };

function request(
  url: string,
  options: { method?: string; body?: unknown; origin?: string } = {},
): Request {
  const headers: Record<string, string> = { host: "localhost" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.origin !== undefined) headers.origin = options.origin;
  return new Request(url, {
    method: options.method ?? "GET",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe("commercial API authorisation boundary", () => {
  it("refuses entitlement reads without a session", async () => {
    const route = createEntitlementsRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(request("http://localhost/api/v1/entitlements"));
    expect(response.status).toBe(401);
  });

  it("refuses subscription reads without a session", async () => {
    const route = createSubscriptionsRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    expect(
      (await route.GET(request("http://localhost/api/v1/subscriptions"))).status,
    ).toBe(401);
  });

  it("rejects a cross-site checkout", async () => {
    const route = createSubscriptionsRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/subscriptions", {
        method: "POST",
        origin: "https://evil.example.com",
        body: { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  it("rejects an invalid checkout payload before any database work", async () => {
    const route = createSubscriptionsRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/subscriptions", {
        method: "POST",
        origin: "http://localhost",
        body: { planSlug: "", interval: "weekly", currencyCode: "ngn" },
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });

  it("refuses cancellation and plan change without a session", async () => {
    const cancel = createCancelRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const change = createPlanChangeRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    expect(
      (
        await cancel.POST(
          request("http://localhost/api/v1/subscriptions/x/cancel", {
            method: "POST",
            origin: "http://localhost",
            body: { reason: "No longer needed for this team" },
          }),
          SUBSCRIPTION_PARAMS,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await change.POST(
          request("http://localhost/api/v1/subscriptions/x/plan-change", {
            method: "POST",
            origin: "http://localhost",
            body: {
              planSlug: "pro",
              interval: "monthly",
              currencyCode: "NGN",
              reason: "Team needs more applications",
            },
          }),
          SUBSCRIPTION_PARAMS,
        )
      ).status,
    ).toBe(401);
  });

  it("refuses organisation billing reads without a session", async () => {
    const route = createOrganisationBillingRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(
      request("http://localhost/api/v1/organisation/x/billing"),
      ORG_PARAMS,
    );
    expect(response.status).toBe(401);
  });

  it("refuses usage writes without a session", async () => {
    const route = createUsageRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/usage", {
        method: "POST",
        origin: "http://localhost",
        body: { featureKey: "saved_opportunity", quantity: 1 },
      }),
    );
    expect(response.status).toBe(401);
  });
});

describe("commercial administration boundary", () => {
  it("refuses admin reads without a session", async () => {
    const commercial = createAdminCommercialRoute({
      actor: NO_ACTOR,
      db: UNREACHABLE_DB,
    });
    const prices = createAdminPricesRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const subscriptions = createAdminSubscriptionsRoute({
      actor: NO_ACTOR,
      db: UNREACHABLE_DB,
    });

    expect(
      (await commercial.GET(request("http://localhost/api/v1/admin/commercial"))).status,
    ).toBe(401);
    expect(
      (
        await prices.POST(
          request("http://localhost/api/v1/admin/prices", {
            method: "POST",
            origin: "http://localhost",
            body: { planVersionId: "x", amountMinor: 100 },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await subscriptions.POST(
          request("http://localhost/api/v1/admin/subscriptions", {
            method: "POST",
            origin: "http://localhost",
            body: { action: "grant", planSlug: "pro" },
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("rejects a cross-site price action", async () => {
    const route = createAdminPriceActionRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/prices/x", {
        method: "POST",
        origin: "https://evil.example.com",
        body: { action: "approve", note: "Approved after review" },
      }),
      PRICE_PARAMS,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  it("rejects an unknown price action before any database work", async () => {
    const route = createAdminPriceActionRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/prices/x", {
        method: "POST",
        origin: "http://localhost",
        body: { action: "delete", note: "Trying an action that does not exist" },
      }),
      PRICE_PARAMS,
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });
});

describe("payment webhook boundary", () => {
  it("rejects an unknown provider without touching the database", async () => {
    const route = createWebhookRoute({ db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/billing/webhooks/unknown", {
        method: "POST",
        body: { event: "charge.success" },
      }),
      { params: Promise.resolve({ provider: "unknown" }) },
    );
    expect(response.status).toBe(404);
  });

  it("rejects an empty body without touching the database", async () => {
    const route = createWebhookRoute({ db: UNREACHABLE_DB });
    const response = await route.POST(
      new Request("http://localhost/api/v1/billing/webhooks/paystack", {
        method: "POST",
        headers: { host: "localhost", "content-type": "application/json" },
      }),
      WEBHOOK_PARAMS,
    );
    expect(response.status).toBe(413);
  });
});
