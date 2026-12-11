import type { PaymentMode, PaymentProvider } from './contract';
import { createPaystackProvider } from './paystack';
import { createStubProvider, type StubProvider } from './stub';

export type PaymentUnavailableReason =
  | 'not_configured'
  | 'unsupported_provider'
  | 'credential_missing'
  | 'live_disabled'
  | 'stub_disabled';

export type PaymentConfig =
  | {
      ok: true;
      provider: PaymentProvider;
      mode: PaymentMode;
      label: string;
      /** True when the adapter is a local stub rather than a real provider. */
      stub: boolean;
    }
  | { ok: false; reason: PaymentUnavailableReason; message: string };

export type PaymentStatusSummary = {
  configured: boolean;
  providerName: string | null;
  label: string;
  mode: PaymentMode | null;
  sandbox: boolean;
  liveBlocked: boolean;
  reason: PaymentUnavailableReason | null;
  message: string;
};

/** Live mode is not implemented in this milestone and is refused in code. */
export const LIVE_MODE_SUPPORTED = false;

const DEFAULT_PAYSTACK_BASE_URL = 'https://api.paystack.co';
const DEFAULT_STUB_SECRET = 'caravan-stub-secret';

function parseMode(value: string | undefined): PaymentMode {
  return value?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
}

/**
 * Resolves the configured adapter from the environment.
 *
 * - Nothing configured: payments are unavailable and the UI says so.
 * - `stub`: allowed outside production only, and always labelled as a stub.
 * - `paystack`: needs a secret key; live mode is refused until live activation is
 *   deliberately implemented and signed off.
 *
 * The credential is read here and passed to the adapter; it is never returned to
 * a caller, a page or a client component.
 */
export function resolvePaymentProvider(
  env: Record<string, string | undefined> = process.env,
): PaymentConfig {
  const requested = env.PAYMENTS_PROVIDER?.trim().toLowerCase();
  if (!requested) {
    return {
      ok: false,
      reason: 'not_configured',
      message: 'No payment provider is configured in this environment.',
    };
  }

  const mode = parseMode(env.PAYMENTS_MODE);

  if (requested === 'stub') {
    if (env.NODE_ENV === 'production') {
      return {
        ok: false,
        reason: 'stub_disabled',
        message: 'The sandbox payment stub is disabled in production.',
      };
    }
    const provider = createStubProvider({
      secret: env.PAYMENTS_STUB_SECRET?.trim() || DEFAULT_STUB_SECRET,
    });
    return {
      ok: true,
      provider,
      mode: 'sandbox',
      label: provider.label,
      stub: true,
    };
  }

  if (requested === 'paystack') {
    if (mode === 'live' && !LIVE_MODE_SUPPORTED) {
      return {
        ok: false,
        reason: 'live_disabled',
        message:
          'Live payments are not enabled in this build. Sandbox mode is the only supported mode.',
      };
    }

    const secretKey = env.PAYSTACK_SECRET_KEY?.trim();
    if (!secretKey) {
      return {
        ok: false,
        reason: 'credential_missing',
        message: 'PAYSTACK_SECRET_KEY is not set, so payments cannot be initialised.',
      };
    }

    const provider = createPaystackProvider({
      secretKey,
      webhookSecret: env.PAYSTACK_WEBHOOK_SECRET?.trim() || null,
      baseUrl: env.PAYSTACK_BASE_URL?.trim() || DEFAULT_PAYSTACK_BASE_URL,
      timeoutMs: 15_000,
      mode,
    });

    return {
      ok: true,
      provider,
      mode,
      label: provider.label,
      stub: false,
    };
  }

  return {
    ok: false,
    reason: 'unsupported_provider',
    message: `The payment provider "${requested}" is not supported.`,
  };
}

/**
 * Safe status for pages and the platform console. Contains no credential and no
 * provider-internal detail.
 */
export function describePaymentStatus(
  env: Record<string, string | undefined> = process.env,
): PaymentStatusSummary {
  const resolved = resolvePaymentProvider(env);
  if (resolved.ok) {
    return {
      configured: true,
      providerName: resolved.provider.name,
      label: resolved.label,
      mode: resolved.mode,
      sandbox: resolved.mode === 'sandbox',
      liveBlocked: !LIVE_MODE_SUPPORTED,
      reason: null,
      message:
        resolved.mode === 'sandbox'
          ? 'Sandbox mode: checkout can create an attempt, but no live money can move.'
          : 'Live mode is configured.',
    };
  }

  return {
    configured: false,
    providerName: env.PAYMENTS_PROVIDER?.trim().toLowerCase() || null,
    label: 'No payment provider',
    mode: null,
    sandbox: true,
    liveBlocked: !LIVE_MODE_SUPPORTED,
    reason: resolved.reason,
    message: resolved.message,
  };
}

/** Narrowing helper for tests that need the stub's `settle`/`sign` methods. */
export function isStubProvider(provider: PaymentProvider): provider is StubProvider {
  return provider.name === 'stub' && typeof (provider as StubProvider).settle === 'function';
}
