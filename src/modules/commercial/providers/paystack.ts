import { AppError } from "@/lib/errors";
import { getEnv } from "@/modules/config/env";
import {
  detectPaystackMode,
  PaymentSafetyError,
  type PaymentMode,
} from "@/modules/config/payments";

import { hmacHex, safeEqual, sha256Hex, toMinorInteger } from "./crypto";
import type {
  CheckoutRequest,
  CheckoutSession,
  NormalizedPaymentEvent,
  PaymentProviderAdapter,
  ProviderDependencies,
} from "./types";

/**
 * Paystack adapter.
 *
 * Test mode only. The secret key never leaves the server, and a live key is
 * refused here even if `BILLING_LIVE_ENABLED` were switched on: live checkout is
 * not implemented, so pretending otherwise would be the dangerous option.
 */
export function createPaystackAdapter(
  deps: ProviderDependencies = {},
): PaymentProviderAdapter {
  const secretKey = getEnv("PAYSTACK_SECRET_KEY");
  const publicKey = getEnv("PAYSTACK_PUBLIC_KEY");
  const mode: PaymentMode = detectPaystackMode(secretKey, publicKey);
  const doFetch = deps.fetch ?? fetch;

  return {
    id: "paystack",
    mode,
    configured: mode !== "NOT_CONFIGURED",

    async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
      assertTestMode("paystack", mode, secretKey);

      const response = await doFetch("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: request.email,
          amount: request.amountMinor,
          currency: request.currencyCode,
          reference: request.reference,
          callback_url: request.callbackUrl,
          metadata: { plan: request.planName },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        throw new AppError("Paystack did not accept the checkout.", {
          code: "CONFIGURATION_ERROR",
          details: { provider: "paystack", status: response.status },
        });
      }

      const payload = (await response.json()) as {
        status?: boolean;
        data?: { authorization_url?: string; reference?: string };
      };
      const url = payload.data?.authorization_url;
      if (!payload.status || !url) {
        throw new AppError("Paystack returned an unusable checkout response.", {
          code: "CONFIGURATION_ERROR",
          details: { provider: "paystack" },
        });
      }
      return {
        provider: "paystack",
        reference: payload.data?.reference ?? request.reference,
        authorizationUrl: url,
        mode: "test",
      };
    },

    verifyWebhookSignature(rawBody: string, headers: Headers): boolean {
      const signature = headers.get("x-paystack-signature");
      if (!signature || !secretKey) return false;
      return safeEqual(hmacHex("sha512", secretKey, rawBody), signature);
    },

    parseWebhook(rawBody: string): NormalizedPaymentEvent {
      const payload = parseJson(rawBody);
      const data = asRecord(payload.data);
      const rawType = typeof payload.event === "string" ? payload.event : "unknown";
      const id = data?.id;
      const status = typeof data?.status === "string" ? data.status : null;

      return {
        provider: "paystack",
        providerEventId: `${rawType}:${String(id ?? sha256Hex(rawBody).slice(0, 32))}`,
        rawType,
        type:
          rawType === "charge.success" && status === "success"
            ? "payment_succeeded"
            : rawType === "charge.failed" || status === "failed"
              ? "payment_failed"
              : "ignored",
        reference: typeof data?.reference === "string" ? data.reference : null,
        amountMinor: toMinorInteger(data?.amount),
        currencyCode:
          typeof data?.currency === "string" ? data.currency.toUpperCase() : null,
      };
    },
  };
}

function assertTestMode(
  provider: string,
  mode: PaymentMode,
  secretKey: string | undefined,
): void {
  if (mode === "LIVE" || mode === "MIXED") {
    throw new PaymentSafetyError(
      `Refusing live ${provider} checkout. Live billing is not implemented and must be approved separately.`,
    );
  }
  if (mode !== "TEST" || !secretKey) {
    throw new PaymentSafetyError(
      `Refusing ${provider} checkout: no test-mode key is configured.`,
    );
  }
}

function parseJson(rawBody: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new AppError("The webhook body is not valid JSON.", { code: "BAD_REQUEST" });
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
