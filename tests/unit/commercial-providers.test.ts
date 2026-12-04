import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PaymentSafetyError } from "@/modules/config/payments";
import { resetEnvCache } from "@/modules/config/env";
import { createFlutterwaveAdapter } from "@/modules/commercial/providers/flutterwave";
import { createPaystackAdapter } from "@/modules/commercial/providers/paystack";
import { majorToMinor, minorToMajorString } from "@/modules/commercial/providers/crypto";

function stubPaystack(mode: "test" | "live" | "missing"): void {
  if (mode === "missing") {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "");
  } else if (mode === "test") {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_caravan");
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_caravan");
  } else {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_live_caravan");
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_live_caravan");
  }
  resetEnvCache();
}

beforeEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("amount conversion", () => {
  it("converts major units to minor units exactly", () => {
    expect(majorToMinor(15000.5)).toBe(1_500_050);
    expect(majorToMinor("15000")).toBe(1_500_000);
    expect(majorToMinor("0.01")).toBe(1);
    expect(majorToMinor("12.345")).toBeNull();
    expect(majorToMinor("not-a-number")).toBeNull();
    expect(minorToMajorString(1_500_050)).toBe("15000.50");
    expect(minorToMajorString(1000, 0)).toBe("1000");
  });
});

describe("paystack adapter", () => {
  it("reports test mode only when test keys are present", () => {
    stubPaystack("test");
    expect(createPaystackAdapter().mode).toBe("TEST");
    stubPaystack("live");
    expect(createPaystackAdapter().mode).toBe("LIVE");
    stubPaystack("missing");
    const adapter = createPaystackAdapter();
    expect(adapter.mode).toBe("NOT_CONFIGURED");
    expect(adapter.configured).toBe(false);
  });

  it("refuses live checkout even though a key is configured", async () => {
    stubPaystack("live");
    const adapter = createPaystackAdapter();
    await expect(
      adapter.createCheckout({
        reference: "crv-1",
        email: "customer@example.com",
        amountMinor: 750_000,
        currencyCode: "NGN",
        planName: "Starter",
        callbackUrl: "http://localhost:3000/account/billing",
      }),
    ).rejects.toBeInstanceOf(PaymentSafetyError);
  });

  it("refuses checkout with no keys rather than calling the provider", async () => {
    stubPaystack("missing");
    const fetchSpy = vi.fn();
    const adapter = createPaystackAdapter({ fetch: fetchSpy as unknown as typeof fetch });
    await expect(
      adapter.createCheckout({
        reference: "crv-1",
        email: "customer@example.com",
        amountMinor: 750_000,
        currencyCode: "NGN",
        planName: "Starter",
        callbackUrl: "http://localhost:3000/account/billing",
      }),
    ).rejects.toBeInstanceOf(PaymentSafetyError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends the amount in minor units to the provider", async () => {
    stubPaystack("test");
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            status: true,
            data: {
              authorization_url: "https://checkout.paystack.test/abc",
              reference: "crv-1",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const adapter = createPaystackAdapter({ fetch: fetchSpy as unknown as typeof fetch });
    const session = await adapter.createCheckout({
      reference: "crv-1",
      email: "customer@example.com",
      amountMinor: 750_000,
      currencyCode: "NGN",
      planName: "Starter",
      callbackUrl: "http://localhost:3000/account/billing",
    });
    expect(session.authorizationUrl).toBe("https://checkout.paystack.test/abc");
    expect(session.mode).toBe("test");
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)) as {
      amount: number;
      currency: string;
    };
    expect(body.amount).toBe(750_000);
    expect(body.currency).toBe("NGN");
  });

  it("verifies the webhook HMAC and rejects a tampered body", () => {
    stubPaystack("test");
    const adapter = createPaystackAdapter();
    const body = JSON.stringify({
      event: "charge.success",
      data: {
        id: 42,
        reference: "crv-1",
        amount: 750000,
        currency: "NGN",
        status: "success",
      },
    });
    const signature = createHmac("sha512", "sk_test_caravan").update(body).digest("hex");

    expect(
      adapter.verifyWebhookSignature(
        body,
        new Headers({ "x-paystack-signature": signature }),
      ),
    ).toBe(true);
    expect(
      adapter.verifyWebhookSignature(
        `${body} `,
        new Headers({ "x-paystack-signature": signature }),
      ),
    ).toBe(false);
    expect(adapter.verifyWebhookSignature(body, new Headers())).toBe(false);

    const event = adapter.parseWebhook(body);
    expect(event.type).toBe("payment_succeeded");
    expect(event.reference).toBe("crv-1");
    expect(event.amountMinor).toBe(750_000);
    expect(event.currencyCode).toBe("NGN");
    expect(event.providerEventId).toBe("charge.success:42");
  });
});

describe("flutterwave adapter", () => {
  it("verifies the static verif-hash header", () => {
    vi.stubEnv("FLUTTERWAVE_SECRET_KEY", "FLWSECK_TEST-abc");
    vi.stubEnv("FLUTTERWAVE_PUBLIC_KEY", "FLWPUBK_TEST-abc");
    vi.stubEnv("FLUTTERWAVE_WEBHOOK_SECRET_HASH", "hash_test_123");
    resetEnvCache();

    const adapter = createFlutterwaveAdapter();
    expect(adapter.mode).toBe("TEST");
    expect(
      adapter.verifyWebhookSignature(
        "{}",
        new Headers({ "verif-hash": "hash_test_123" }),
      ),
    ).toBe(true);
    expect(
      adapter.verifyWebhookSignature("{}", new Headers({ "verif-hash": "wrong" })),
    ).toBe(false);

    const event = adapter.parseWebhook(
      JSON.stringify({
        event: "charge.completed",
        data: {
          id: 7,
          tx_ref: "crv-2",
          amount: "15000.50",
          currency: "NGN",
          status: "successful",
        },
      }),
    );
    expect(event.type).toBe("payment_succeeded");
    expect(event.amountMinor).toBe(1_500_050);
    expect(event.reference).toBe("crv-2");
  });
});
