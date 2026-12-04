import type { PaymentProviderKey } from "@/modules/database/schema";
import type { PaymentMode } from "@/modules/config/payments";

/**
 * Provider abstraction.
 *
 * Everything a payment provider must do is expressed once, here: initialise a
 * checkout, verify that a webhook really came from the provider, and turn the
 * provider's payload into one normalised event. Subscription and invoice logic
 * never sees a provider-specific field, so adding a provider cannot leak into
 * the commercial domain.
 *
 * Live operation is not implemented. `createCheckout` only works with test
 * keys, and refuses anything else regardless of `BILLING_LIVE_ENABLED`.
 */

export interface CheckoutRequest {
  readonly reference: string;
  readonly email: string;
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly planName: string;
  readonly callbackUrl: string;
}

export interface CheckoutSession {
  readonly provider: PaymentProviderKey;
  readonly reference: string;
  readonly authorizationUrl: string;
  readonly mode: "test";
}

export type NormalizedEventType = "payment_succeeded" | "payment_failed" | "ignored";

export interface NormalizedPaymentEvent {
  readonly provider: PaymentProviderKey;
  readonly providerEventId: string;
  readonly type: NormalizedEventType;
  readonly rawType: string;
  readonly reference: string | null;
  readonly amountMinor: number | null;
  readonly currencyCode: string | null;
}

export interface PaymentProviderAdapter {
  readonly id: PaymentProviderKey;
  readonly mode: PaymentMode;
  readonly configured: boolean;
  /** Test-mode checkout only. Throws `PaymentSafetyError` otherwise. */
  createCheckout(request: CheckoutRequest): Promise<CheckoutSession>;
  verifyWebhookSignature(rawBody: string, headers: Headers): boolean;
  parseWebhook(rawBody: string): NormalizedPaymentEvent;
}

export interface ProviderDependencies {
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
}
