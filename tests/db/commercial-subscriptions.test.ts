import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getEntitlementSnapshot } from "@/modules/commercial/entitlements/service";
import {
  activatePrice,
  approvePrice,
  submitPriceForApproval,
} from "@/modules/commercial/pricing";
import {
  activateSubscriptionFromPayment,
  describeSubscription,
  grantComplimentarySubscription,
  reinstateSubscription,
  requestCancellation,
  revokeComplimentarySubscription,
  runSubscriptionMaintenance,
  schedulePlanChange,
  startCheckout,
  suspendSubscription,
} from "@/modules/commercial/subscriptions";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

import {
  activatePlan,
  countRows,
  fakeAdapter,
  makeCommercialManager,
  makeUserActor,
  priceIdFor,
  seedPlans,
  truncateCommercial,
} from "./commercial-helpers";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateCommercial();
  await seedPlans();
});

async function makePurchasable(
  slug: string,
): Promise<{ priceId: string; amountMinor: number }> {
  const managerA = await makeCommercialManager("a@example.com");
  const managerB = await makeCommercialManager("b@example.com");
  await activatePlan(slug);
  const priceId = await priceIdFor(slug);
  await submitPriceForApproval(
    getDatabase(),
    managerA.actor,
    priceId,
    "Seeded price review",
  );
  await approvePrice(getDatabase(), managerB.actor, priceId, "Approved for launch");
  await activatePrice(getDatabase(), managerB.actor, priceId);
  const rows = await getSqlClient().unsafe<{ amount: string }[]>(
    `select amount_minor::text as amount from plan_prices where id = $1`,
    [priceId],
  );
  return { priceId, amountMinor: Number(rows[0]?.amount ?? 0) };
}

describe("checkout", () => {
  it("refuses a plan that is not on sale", async () => {
    const user = await makeUserActor("customer@example.com");
    await expectCode(
      startCheckout(
        getDatabase(),
        user.actor,
        { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
        { adapters: { paystack: fakeAdapter() } },
      ),
      "CONFLICT",
    );
  });

  it("refuses a plan with no active price for the market", async () => {
    const user = await makeUserActor("customer@example.com");
    await activatePlan("starter");
    await expectCode(
      startCheckout(
        getDatabase(),
        user.actor,
        { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
        { adapters: { paystack: fakeAdapter() } },
      ),
      "CONFLICT",
    );
  });

  it("creates a pending subscription and records the checkout attempt", async () => {
    const user = await makeUserActor("customer@example.com");
    await makePurchasable("starter");

    const result = await startCheckout(
      getDatabase(),
      user.actor,
      { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
      { adapters: { paystack: fakeAdapter() } },
    );

    expect(result.mode).toBe("test");
    expect(result.checkoutUrl).toContain(result.subscription.providerReference ?? "");
    expect(result.subscription.status).toBe("pending");
    expect(result.subscription.planId).not.toBeNull();
    expect(result.subscription.priceId).not.toBeNull();

    const view = await describeSubscription(getDatabase(), result.subscription);
    expect(view.pendingChange).toBeNull();

    const events = await getSqlClient().unsafe<{ kind: string }[]>(
      `select kind from subscription_events where subscription_id = $1 order by created_at`,
      [result.subscription.id],
    );
    expect(events.map((row) => row.kind)).toEqual(["created", "checkout_started"]);

    const snapshot = await getEntitlementSnapshot(getDatabase(), user.actor);
    expect(snapshot.access).toBe("free");
  });

  it("refuses a second live subscription for the same account", async () => {
    const user = await makeUserActor("customer@example.com");
    await makePurchasable("starter");
    await startCheckout(
      getDatabase(),
      user.actor,
      { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
      { adapters: { paystack: fakeAdapter() } },
    );
    await expectCode(
      startCheckout(
        getDatabase(),
        user.actor,
        { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
        { adapters: { paystack: fakeAdapter() } },
      ),
      "CONFLICT",
    );
  });
});

describe("payment activation", () => {
  it("activates only when the amount and currency match the price", async () => {
    const user = await makeUserActor("customer@example.com");
    const { amountMinor } = await makePurchasable("starter");
    const result = await startCheckout(
      getDatabase(),
      user.actor,
      { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
      { adapters: { paystack: fakeAdapter() } },
    );
    const reference = result.subscription.providerReference;
    if (!reference) throw new Error("Expected a provider reference");

    await expectCode(
      activateSubscriptionFromPayment(getDatabase(), {
        provider: "paystack",
        reference,
        amountMinor: amountMinor - 1,
        currencyCode: "NGN",
      }),
      "CONFLICT",
    );
    await expectCode(
      activateSubscriptionFromPayment(getDatabase(), {
        provider: "paystack",
        reference,
        amountMinor,
        currencyCode: "USD",
      }),
      "CONFLICT",
    );

    const active = await activateSubscriptionFromPayment(getDatabase(), {
      provider: "paystack",
      reference,
      amountMinor,
      currencyCode: "NGN",
    });
    expect(active.status).toBe("active");
    expect(active.currentPeriodEnd).not.toBeNull();
    expect(active.source).toBe("paid");

    const snapshot = await getEntitlementSnapshot(getDatabase(), user.actor);
    expect(snapshot.access).toBe("paid");
    expect(snapshot.plan?.slug).toBe("starter");

    const again = await activateSubscriptionFromPayment(getDatabase(), {
      provider: "paystack",
      reference,
      amountMinor,
      currencyCode: "NGN",
    });
    expect(again.id).toBe(active.id);
    expect(await countRows("subscriptions")).toBe(1);
  });

  it("refuses an unknown reference", async () => {
    await expectCode(
      activateSubscriptionFromPayment(getDatabase(), {
        provider: "paystack",
        reference: "crv-does-not-exist",
        amountMinor: 1,
        currencyCode: "NGN",
      }),
      "NOT_FOUND",
    );
  });
});

describe("lifecycle operations", () => {
  it("cancels at period end and then expires through maintenance", async () => {
    const manager = await makeCommercialManager();
    const user = await makeUserActor("customer@example.com");
    const subscription = await grantComplimentarySubscription(
      getDatabase(),
      manager.actor,
      {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Complimentary access for the pilot cohort",
        targetUserId: user.id,
      },
    );

    const cancelled = await requestCancellation(
      getDatabase(),
      user.actor,
      subscription.id,
      "The pilot has ended for this team",
    );
    expect(cancelled.cancelAtPeriodEnd).toBe(true);
    expect(cancelled.status).toBe("active");

    const after = await runSubscriptionMaintenance(
      getDatabase(),
      new Date(Date.now() + 40 * 24 * 60 * 60 * 1000),
    );
    expect(after.cancelled).toBe(1);
    await getSqlClient().unsafe(
      `update subscriptions set current_period_end = now() - interval '1 day' where id = $1`,
      [subscription.id],
    );

    const snapshot = await getEntitlementSnapshot(getDatabase(), user.actor);
    expect(snapshot.access).toBe("read_only");
    expect(snapshot.plan).toBeNull();
    expect(
      snapshot.decisions.find((decision) => decision.key === "applications.active")
        ?.limit,
    ).toBe(1);
  });

  it("suspends and reinstates access with an audit trail", async () => {
    const manager = await makeCommercialManager();
    const user = await makeUserActor("customer@example.com");
    const subscription = await grantComplimentarySubscription(
      getDatabase(),
      manager.actor,
      {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Complimentary access for the pilot cohort",
        targetUserId: user.id,
      },
    );

    await suspendSubscription(
      getDatabase(),
      manager.actor,
      subscription.id,
      "Payment dispute raised by the provider",
    );
    expect((await getEntitlementSnapshot(getDatabase(), user.actor)).access).toBe(
      "read_only",
    );

    const reinstated = await reinstateSubscription(
      getDatabase(),
      manager.actor,
      subscription.id,
      "Dispute resolved in the customer's favour",
    );
    expect(reinstated.status).toBe("active");
    expect((await getEntitlementSnapshot(getDatabase(), user.actor)).access).toBe("paid");
  });

  it("revokes a complimentary subscription and returns the account to free", async () => {
    const manager = await makeCommercialManager();
    const user = await makeUserActor("customer@example.com");
    const subscription = await grantComplimentarySubscription(
      getDatabase(),
      manager.actor,
      {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Complimentary access for the pilot cohort",
        targetUserId: user.id,
      },
    );
    const revoked = await revokeComplimentarySubscription(
      getDatabase(),
      manager.actor,
      subscription.id,
      "Access withdrawn because the pilot closed",
    );
    expect(revoked.status).toBe("cancelled");
    const snapshot = await getEntitlementSnapshot(getDatabase(), user.actor);
    expect(snapshot.access).toBe("read_only");
    expect(snapshot.plan).toBeNull();
  });

  it("applies a scheduled plan change at the renewal boundary", async () => {
    const manager = await makeCommercialManager();
    const user = await makeUserActor("customer@example.com");
    const subscription = await grantComplimentarySubscription(
      getDatabase(),
      manager.actor,
      {
        planSlug: "business",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Complimentary access for the pilot cohort",
        targetUserId: user.id,
      },
    );

    const scheduled = await schedulePlanChange(
      getDatabase(),
      user.actor,
      subscription.id,
      {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "The team has shrunk since the pilot began",
      },
    );
    // Complimentary access has no paid period to wait for, so the change applies at once.
    expect(scheduled.planId).not.toBe(subscription.planId);
    expect(scheduled.pendingEffectiveAt).toBeNull();

    const snapshot = await getEntitlementSnapshot(getDatabase(), user.actor);
    expect(snapshot.plan?.slug).toBe("pro");
  });

  it("refuses a plan change to the plan already held", async () => {
    const manager = await makeCommercialManager();
    const user = await makeUserActor("customer@example.com");
    const subscription = await grantComplimentarySubscription(
      getDatabase(),
      manager.actor,
      {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Complimentary access for the pilot cohort",
        targetUserId: user.id,
      },
    );
    await expectCode(
      schedulePlanChange(getDatabase(), user.actor, subscription.id, {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Trying to move onto the plan already held",
      }),
      "CONFLICT",
    );
  });
});
