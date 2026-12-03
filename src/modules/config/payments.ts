import { getBooleanEnv, getEnv } from "./env";

export type PaymentMode = "NOT_CONFIGURED" | "TEST" | "LIVE" | "MIXED" | "UNKNOWN";

export type ProviderStatus = {
  readonly configured: boolean;
  readonly mode: PaymentMode;
};

function combine(a: PaymentMode, b: PaymentMode): PaymentMode {
  if (a === "NOT_CONFIGURED") return b;
  if (b === "NOT_CONFIGURED") return a;
  if (a === b) return a;
  if (a === "UNKNOWN" || b === "UNKNOWN") return "UNKNOWN";
  return "MIXED";
}

function classifyPaystackKey(key: string): PaymentMode {
  if (key.startsWith("sk_test_") || key.startsWith("pk_test_")) return "TEST";
  if (key.startsWith("sk_live_") || key.startsWith("pk_live_")) return "LIVE";
  return "UNKNOWN";
}

function classifyFlutterwaveKey(key: string): PaymentMode {
  if (key.includes("TEST")) return "TEST";
  if (key.startsWith("FLWSECK-") || key.startsWith("FLWPUBK-")) return "LIVE";
  return "UNKNOWN";
}

/**
 * Detects operating mode from key prefixes rather than from configuration
 * flags, because the prefix is the only trustworthy signal of where money
 * would actually move.
 */
export function detectPaystackMode(
  secretKey: string | undefined,
  publicKey: string | undefined,
): PaymentMode {
  let mode: PaymentMode = "NOT_CONFIGURED";
  if (secretKey) mode = combine(mode, classifyPaystackKey(secretKey));
  if (publicKey) mode = combine(mode, classifyPaystackKey(publicKey));
  return mode;
}

export function detectFlutterwaveMode(
  secretKey: string | undefined,
  publicKey: string | undefined,
): PaymentMode {
  let mode: PaymentMode = "NOT_CONFIGURED";
  if (secretKey) mode = combine(mode, classifyFlutterwaveKey(secretKey));
  if (publicKey) mode = combine(mode, classifyFlutterwaveKey(publicKey));
  return mode;
}

export interface PaymentStatus {
  readonly mode: PaymentMode;
  readonly paystack: ProviderStatus;
  readonly flutterwave: ProviderStatus;
  readonly liveEnabled: boolean;
  readonly safe: boolean;
  readonly reasons: readonly string[];
}

export class PaymentSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentSafetyError";
  }
}

export function getPaymentStatus(): PaymentStatus {
  const paystackMode = detectPaystackMode(
    getEnv("PAYSTACK_SECRET_KEY"),
    getEnv("PAYSTACK_PUBLIC_KEY"),
  );
  const flutterwaveMode = detectFlutterwaveMode(
    getEnv("FLUTTERWAVE_SECRET_KEY"),
    getEnv("FLUTTERWAVE_PUBLIC_KEY"),
  );
  const liveEnabled = getBooleanEnv("BILLING_LIVE_ENABLED", false);

  const mode = combine(paystackMode, flutterwaveMode);
  const reasons: string[] = [];

  if (mode === "MIXED") {
    reasons.push("Test and live keys are configured at the same time.");
  }
  if (mode === "UNKNOWN") {
    reasons.push("A configured payment key has an unrecognised prefix.");
  }
  if ((mode === "LIVE" || mode === "MIXED") && !liveEnabled) {
    reasons.push("Live payment keys are present but BILLING_LIVE_ENABLED is not true.");
  }

  return {
    mode,
    paystack: { configured: paystackMode !== "NOT_CONFIGURED", mode: paystackMode },
    flutterwave: {
      configured: flutterwaveMode !== "NOT_CONFIGURED",
      mode: flutterwaveMode,
    },
    liveEnabled,
    safe: reasons.length === 0,
    reasons,
  };
}

/**
 * Called by anything that could move money. Refuses to proceed when live keys
 * exist without explicit approval, so a misconfigured environment fails loudly
 * instead of charging a real customer.
 */
export function assertPaymentSafety(): void {
  const status = getPaymentStatus();
  if (!status.safe) {
    throw new PaymentSafetyError(
      `Refusing payment operation: ${status.reasons.join(" ")}`,
    );
  }
  if (status.mode === "NOT_CONFIGURED") {
    throw new PaymentSafetyError(
      "Refusing payment operation: no payment provider is configured.",
    );
  }
}
