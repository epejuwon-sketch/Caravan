import { createHmac } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import {
  applyPayment,
  createDraftInvoice,
  getInvoice,
  issueInvoice,
  listInvoices,
  voidInvoice,
} from "@/modules/commercial/billing/invoices";
import { handlePaymentWebhook } from "@/modules/commercial/billing/webhooks";
import {
  activatePrice,
  approvePrice,
  submitPriceForApproval,
} from "@/modules/commercial/pricing";
import { startCheckout } from "@/modules/commercial/subscriptions";
import { resetEnvCache } from "@/modules/config/env";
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
  vi.unstubAllEnvs();
  resetEnvCache();
});

async function makePurchasable(slug: string): Promise<number> {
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
  return Number(rows[0]?.amount ?? 0);
}

describe("invoices", () => {
  it("totals lines from integer minor units and issues a reference", async () => {
    const manager = await makeCommercialManager();
    const customer = await makeUserActor("customer@example.com");

    const draft = await createDraftInvoice(getDatabase(), manager.actor, {
      targetUserId: customer.id,
      currencyCode: "NGN",
      lines: [
        { description: "Starter plan, monthly", quantity: "1", unitAmountMinor: 750_000 },
        { description: "Extra seat", quantity: "2", unitAmountMinor: 50_000 },
      ],
    });

    expect(draft.invoice.status).toBe("draft");
    expect(draft.invoice.subtotalMinor).toBe(850_000);
    expect(draft.invoice.totalMinor).toBe(850_000);
    expect(draft.invoice.amountPaidMinor).toBe(0);
    expect(draft.invoice.reference).toMatch(/^CRV-\d{6}-[0-9A-F]{8}$/);

    const issued = await issueInvoice(getDatabase(), manager.actor, draft.invoice.id);
    expect(issued.status).toBe("issued");
    expect(issued.issuedAt).not.toBeNull();
  });

  it("refuses a line with fractional minor units or a zero total", async () => {
    const manager = await makeCommercialManager();
    const customer = await makeUserActor("customer@example.com");
    await expectCode(
      createDraftInvoice(getDatabase(), manager.actor, {
        targetUserId: customer.id,
        currencyCode: "NGN",
        lines: [{ description: "Broken", quantity: "1", unitAmountMinor: 12.5 }],
      }),
      "BAD_REQUEST",
    );
    await expectCode(
      createDraftInvoice(getDatabase(), manager.actor, {
        targetUserId: customer.id,
        currencyCode: "NGN",
        lines: [],
      }),
      "BAD_REQUEST",
    );
  });

  it("tracks partial payment, refuses overpayment, then settles", async () => {
    const manager = await makeCommercialManager();
    const customer = await makeUserActor("customer@example.com");
    const draft = await createDraftInvoice(getDatabase(), manager.actor, {
      targetUserId: customer.id,
      currencyCode: "NGN",
      lines: [
        { description: "Pro plan, monthly", quantity: "1", unitAmountMinor: 1_500_000 },
      ],
    });
    await issueInvoice(getDatabase(), manager.actor, draft.invoice.id);

    const partial = await applyPayment(getDatabase(), {
      invoiceId: draft.invoice.id,
      amountMinor: 500_000,
      currencyCode: "NGN",
      provider: "paystack",
      providerReference: "pay-partial-1",
    });
    expect(partial.status).toBe("partially_paid");
    expect(partial.amountPaidMinor).toBe(500_000);

    await expectCode(
      applyPayment(getDatabase(), {
        invoiceId: draft.invoice.id,
        amountMinor: 1_100_000,
        currencyCode: "NGN",
        provider: "paystack",
        providerReference: "pay-over-1",
      }),
      "CONFLICT",
    );
    await expectCode(
      applyPayment(getDatabase(), {
        invoiceId: draft.invoice.id,
        amountMinor: 100_000,
        currencyCode: "USD",
        provider: "paystack",
        providerReference: "pay-currency-1",
      }),
      "CONFLICT",
    );

    const settled = await applyPayment(getDatabase(), {
      invoiceId: draft.invoice.id,
      amountMinor: 1_000_000,
      currencyCode: "NGN",
      provider: "paystack",
      providerReference: "pay-rest-1",
    });
    expect(settled.status).toBe("paid");
    expect(settled.amountPaidMinor).toBe(1_500_000);

    await expectCode(
      voidInvoice(
        getDatabase(),
        manager.actor,
        draft.invoice.id,
        "Trying to void a paid invoice",
      ),
      "CONFLICT",
    );
  });

  it("keeps invoices private to their subject", async () => {
    const manager = await makeCommercialManager();
    const customer = await makeUserActor("customer@example.com");
    const other = await makeUserActor("other@example.com");
    const draft = await createDraftInvoice(getDatabase(), manager.actor, {
      targetUserId: customer.id,
      currencyCode: "NGN",
      lines: [{ description: "Starter plan", quantity: "1", unitAmountMinor: 750_000 }],
    });

    expect(await listInvoices(getDatabase(), customer.actor)).toHaveLength(1);
    expect(await listInvoices(getDatabase(), other.actor)).toHaveLength(0);
    await expectCode(
      getInvoice(getDatabase(), other.actor, draft.invoice.id),
      "NOT_FOUND",
    );
  });

  it("refuses invoice creation without the commercial permission", async () => {
    const customer = await makeUserActor("customer@example.com");
    await expectCode(
      createDraftInvoice(getDatabase(), customer.actor, {
        targetUserId: customer.id,
        currencyCode: "NGN",
        lines: [
          { description: "Self-service invoice", quantity: "1", unitAmountMinor: 100 },
        ],
      }),
      "FORBIDDEN",
    );
  });
});

describe("provider webhooks", () => {
  function sign(body: string, secret = "sk_test_caravan"): Headers {
    return new Headers({
      "x-paystack-signature": createHmac("sha512", secret).update(body).digest("hex"),
    });
  }

  async function pendingCheckout(amountMinor: number) {
    const user = await makeUserActor("customer@example.com");
    const result = await startCheckout(
      getDatabase(),
      user.actor,
      { planSlug: "starter", interval: "monthly", currencyCode: "NGN" },
      { adapters: { paystack: fakeAdapter() } },
    );
    expect(amountMinor).toBeGreaterThan(0);
    return { user, subscription: result.subscription };
  }

  function chargeBody(reference: string, amountMinor: number, id = 1001): string {
    return JSON.stringify({
      event: "charge.success",
      data: { id, reference, amount: amountMinor, currency: "NGN", status: "success" },
    });
  }

  beforeEach(() => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_caravan");
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_caravan");
    resetEnvCache();
  });

  it("activates the subscription and settles its invoice once", async () => {
    const amountMinor = await makePurchasable("starter");
    const { subscription } = await pendingCheckout(amountMinor);
    const reference = subscription.providerReference;
    if (!reference) throw new Error("Expected a provider reference");

    const manager = await makeCommercialManager("billing@example.com");
    const invoice = await createDraftInvoice(getDatabase(), manager.actor, {
      subscriptionId: subscription.id,
      targetUserId: subscription.ownerUserId,
      provider: "paystack",
      providerReference: reference,
      currencyCode: "NGN",
      lines: [
        {
          description: "Starter plan, monthly",
          quantity: "1",
          unitAmountMinor: amountMinor,
        },
      ],
    });
    await issueInvoice(getDatabase(), manager.actor, invoice.invoice.id);

    const body = chargeBody(reference, amountMinor);
    const first = await handlePaymentWebhook(getDatabase(), "paystack", body, sign(body));
    expect(first.status).toBe("processed");
    expect(first.subscriptionId).toBe(subscription.id);
    expect(first.invoiceId).toBe(invoice.invoice.id);

    const [row] = await getSqlClient().unsafe<{ status: string; amount_paid: string }[]>(
      `select s.status, i.amount_paid_minor::text as amount_paid
       from subscriptions s join invoices i on i.subscription_id = s.id
       where s.id = $1`,
      [subscription.id],
    );
    expect(row?.status).toBe("active");
    expect(Number(row?.amount_paid)).toBe(amountMinor);

    const replay = await handlePaymentWebhook(
      getDatabase(),
      "paystack",
      body,
      sign(body),
    );
    expect(replay.status).toBe("duplicate");
    expect(await countRows("payment_events")).toBe(1);
  });

  it("records a failed event when the signature does not match", async () => {
    const amountMinor = await makePurchasable("starter");
    const { subscription } = await pendingCheckout(amountMinor);
    const reference = subscription.providerReference ?? "";
    const body = chargeBody(reference, amountMinor);

    await expectCode(
      handlePaymentWebhook(getDatabase(), "paystack", body, sign(body, "sk_test_wrong")),
      "FORBIDDEN",
    );
    const events = await getSqlClient().unsafe<{ status: string }[]>(
      `select status from payment_events`,
    );
    expect(events).toEqual([{ status: "failed" }]);
  });

  it("refuses a payment whose amount does not match the price", async () => {
    const amountMinor = await makePurchasable("starter");
    const { subscription } = await pendingCheckout(amountMinor);
    const reference = subscription.providerReference ?? "";
    const body = chargeBody(reference, amountMinor - 100);

    await expectCode(
      handlePaymentWebhook(getDatabase(), "paystack", body, sign(body)),
      "CONFLICT",
    );
    const [row] = await getSqlClient().unsafe<{ status: string }[]>(
      `select status from subscriptions where id = $1`,
      [subscription.id],
    );
    expect(row?.status).toBe("pending");
  });

  it("ignores an event type it does not act on", async () => {
    const body = JSON.stringify({
      event: "transfer.success",
      data: { id: 55, reference: "crv-unknown", amount: 1, currency: "NGN" },
    });
    const result = await handlePaymentWebhook(
      getDatabase(),
      "paystack",
      body,
      sign(body),
    );
    expect(result.status).toBe("ignored");
  });
});
