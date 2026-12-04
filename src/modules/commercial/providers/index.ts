import { AppError } from "@/lib/errors";
import type { PaymentProviderKey } from "@/modules/database/schema";

import { createFlutterwaveAdapter } from "./flutterwave";
import { createPaystackAdapter } from "./paystack";
import type { PaymentProviderAdapter, ProviderDependencies } from "./types";

export * from "./types";

const BUILDERS: Record<
  PaymentProviderKey,
  (deps?: ProviderDependencies) => PaymentProviderAdapter
> = {
  paystack: createPaystackAdapter,
  flutterwave: createFlutterwaveAdapter,
};

export function isPaymentProviderKey(value: string): value is PaymentProviderKey {
  return value === "paystack" || value === "flutterwave";
}

export function getProviderAdapter(
  id: PaymentProviderKey,
  deps: ProviderDependencies = {},
): PaymentProviderAdapter {
  const build = BUILDERS[id];
  if (!build) {
    throw new AppError("Unknown payment provider.", {
      code: "BAD_REQUEST",
      details: { provider: id },
    });
  }
  return build(deps);
}

/** Configuration summary for the admin screen: never includes a key. */
export function providerConfiguration(): ReadonlyArray<{
  readonly provider: PaymentProviderKey;
  readonly configured: boolean;
  readonly mode: string;
  readonly webhookConfigured: boolean;
}> {
  return (Object.keys(BUILDERS) as PaymentProviderKey[]).map((provider) => {
    const adapter = BUILDERS[provider]();
    return {
      provider,
      configured: adapter.configured,
      mode: adapter.mode,
      webhookConfigured:
        provider === "paystack"
          ? adapter.configured
          : adapter.configured && Boolean(process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH),
    };
  });
}
