import { AppError } from "@/lib/errors";
import { getEnv } from "@/modules/config/env";
import {
  detectFlutterwaveMode,
  PaymentSafetyError,
  type PaymentMode,
} from "@/modules/config/payments";

import { majorToMinor, minorToMajorString, safeEqual, sha256Hex } from "./crypto";
import type {
  CheckoutRequest,
  CheckoutSession,
  NormalizedPaymentEvent,
  PaymentProviderAdapter,
  ProviderDependencies,
} from "./types";

/**
 * Flutterwave adapter.
 *
 * Test mode only. Flutterwave expects major units, so the amount is converted
 * from integer minor units without floating point. Its webhook carries a static
 * `verif-hash` header rather than a body signature, which is why the configured
 * hash is compared in constant time and never logged.
 */
export function createFlutterwaveAdapter(
  deps: ProviderDependencies = {},
): PaymentProviderAdapter {
  const secretKey = getEnv("FLUTTERWAVE_SECRET_KEY");
  const publicKey = getEnv("FLUTTERWAVE_PUBLIC_KEY");
  const webhookHash = getEnv("FLUTTERWAVE_WEBHOOK_SECRET_HASH");
  const mode: PaymentMode = detectFlutterwaveMode(secretKey, publicKey);
  const doFetch = deps.fetch ?? fetch;

  return {
    id: "flutterwave",
    mode,
    configured: mode !== "NOT_CONFIGURED",

    async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
      assertTestMode("flutterwave", mode, secretKey);

      const response = await doFetch("https://api.flutterwave.com/v3/payments", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tx_ref: request.reference,
          amount: minorToMajorString(request.amountMinor, 2),
          currency: request.currencyCode,
          redirect_url: request.callbackUrl,
          customer: { email: request.email },
          customizations: { title: request.planName },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        throw new AppError("Flutterwave did not accept the checkout.", {
          code: "CONFIGURATION_ERROR",
          details: { provider: "flutterwave", status: response.status },
        });
      }

      const payload = (await response.json()) as {
        status?: string;
        data?: { link?: string };
      };
      const url = payload.data?.link;
      if (payload.status !== "success" || !url) {
        throw new AppError("Flutterwave returned an unusable checkout response.", {
          code: "CONFIGURATION_ERROR",
          details: { provider: "flutterwave" },
        });
      }
      return {
        provider: "flutterwave",
        reference: request.reference,
        authorizationUrl: url,
        mode: "test",
      };
    },

    verifyWebhookSignature(_rawBody: string, headers: Headers): boolean {
      const provided = headers.get("verif-hash");
      if (!provided || !webhookHash) return false;
      return safeEqual(provided, webhookHash);
    },

    parseWebhook(rawBody: string): NormalizedPaymentEvent {
      const payload = parseJson(rawBody);
      const data = asRecord(payload.data);
      const rawType = typeof payload.event === "string" ? payload.event : "unknown";
      const id = data?.id;
      const status = typeof data?.status === "string" ? data.status : null;

      return {
        provider: "flutterwave",
        providerEventId: `${rawType}:${String(id ?? sha256Hex(rawBody).slice(0, 32))}`,
        rawType,
        type:
          status === "successful"
            ? "payment_succeeded"
            : status === "failed"
              ? "payment_failed"
              : "ignored",
        reference: typeof data?.tx_ref === "string" ? data.tx_ref : null,
        amountMinor: majorToMinor(data?.amount, 2),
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
