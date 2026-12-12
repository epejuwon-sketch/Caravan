/**
 * Provider-agnostic payment adapter contract.
 *
 * Adapters are the only code that talks to a payment provider. They never touch
 * the database, never decide entitlements, and never see a card number: the
 * hosted checkout collects payment details, and CARAVAN only ever handles a
 * reference, an amount and a provider status.
 */

export type PaymentMode = 'sandbox' | 'live';

export type PaymentProviderName = 'paystack' | 'stub';

export type InitializePaymentInput = {
  /** Reference CARAVAN generated and stored on the payment attempt. */
  reference: string;
  amountMinor: number;
  currencyCode: string;
  email: string;
  callbackUrl: string;
  metadata: Record<string, string>;
};

export type InitializePaymentResult =
  | { ok: true; authorizationUrl: string | null }
  | { ok: false; code: 'provider_error' | 'provider_unavailable'; message: string };

export type VerifiedTransactionStatus = 'success' | 'failed' | 'pending' | 'reversed';

export type VerifiedTransaction = {
  reference: string;
  providerTransactionId: string;
  status: VerifiedTransactionStatus;
  amountMinor: number;
  currencyCode: string;
  /** The provider's own status string, kept verbatim for reconciliation. */
  providerStatus: string;
  metadata: Record<string, unknown>;
};

export type VerifyPaymentResult =
  | { ok: true; transaction: VerifiedTransaction }
  | { ok: false; code: 'provider_error' | 'provider_unavailable'; message: string };

/**
 * What a verified webhook tells us. The webhook is only an *address*: the
 * pipeline re-verifies the transaction with the provider before changing any
 * state, so a correctly-signed payload still cannot invent an amount.
 */
export type ParsedWebhookEvent = {
  /** Stable provider-side event identity, used for replay protection. */
  eventId: string;
  eventType: string;
  /** Provider transaction reference the event points at, when it has one. */
  reference: string | null;
  providerTransactionId: string | null;
  /** Status claimed by the event. Informational: the verify call decides. */
  claimedStatus: VerifiedTransactionStatus | null;
};

export type WebhookParseResult =
  { ok: true; event: ParsedWebhookEvent } | { ok: false; reason: string };

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  readonly mode: PaymentMode;
  /** Human label for honest status copy, e.g. "Paystack (sandbox)". */
  readonly label: string;
  initializePayment(input: InitializePaymentInput): Promise<InitializePaymentResult>;
  verifyPayment(reference: string): Promise<VerifyPaymentResult>;
  /**
   * Verifies the signature over the *raw* body and extracts the event identity.
   * Implementations must not trust the parsed JSON before the signature passes.
   */
  parseWebhook(headers: WebhookHeaders, rawBody: string, now: Date): WebhookParseResult;
}

export function headerValue(headers: WebhookHeaders, name: string): string | undefined {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  return direct;
}
