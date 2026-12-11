import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  headerValue,
  type InitializePaymentInput,
  type InitializePaymentResult,
  type PaymentProvider,
  type VerifyPaymentResult,
  type VerifiedTransactionStatus,
  type WebhookHeaders,
  type WebhookParseResult,
} from './contract';

export type PaystackConfig = {
  secretKey: string;
  /**
   * `whsec_…` signing secret from the dashboard. When set, the timestamped
   * `Paystack-Signature` header is required; the legacy `x-paystack-signature`
   * header is only accepted when no signing secret is configured.
   */
  webhookSecret: string | null;
  baseUrl: string;
  timeoutMs: number;
  mode: 'sandbox' | 'live';
};

type PaystackWebhookBody = {
  event?: string;
  data?: { id?: number | string; reference?: string; status?: string };
};

/** Reject timestamped signatures older than this, so a captured event cannot be replayed. */
const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * A checkout URL is handed to `redirect()`, so it is an open-redirect sink if the
 * provider response is ever wrong or hostile. Only an `https:` URL on Paystack's
 * checkout host (or the configured API host) is followed; anything else fails the
 * initialisation instead of sending the customer somewhere unverified.
 */
export function isSafeCheckoutUrl(candidate: string, baseUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const allowed = new Set(['checkout.paystack.com']);
  try {
    allowed.add(new URL(baseUrl).host);
  } catch {
    // A malformed base URL cannot vouch for anything.
  }
  return allowed.has(url.host);
}

function safeEqualHex(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  if (expected.length === 0 || expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

function mapStatus(status: unknown): VerifiedTransactionStatus {
  switch (status) {
    case 'success':
      return 'success';
    case 'failed':
    case 'abandoned':
      return 'failed';
    case 'reversed':
      return 'reversed';
    default:
      return 'pending';
  }
}

/**
 * Paystack adapter.
 *
 * Documented behaviour used here:
 * - Initialise: `POST /transaction/initialize` with `amount` in the currency's
 *   subunit (kobo for NGN) and a client-generated `reference`.
 * - Verify: `GET /transaction/verify/:reference` with a Bearer secret key.
 * - Webhook: `x-paystack-signature` is an HMAC SHA512 of the raw body signed
 *   with the secret key; the newer `Paystack-Signature` header signs
 *   `"<timestamp>.<raw body>"` with the `whsec_` webhook secret and carries `t=`
 *   and one or more `v1=` values.
 *
 * The secret key never leaves this server-side module and is never included in
 * an error message.
 */
export function createPaystackProvider(config: PaystackConfig): PaymentProvider {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');

  async function request(path: string, init: RequestInit): Promise<unknown> {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${config.secretKey}`,
        'Content-Type': 'application/json',
        ...init.headers,
      },
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return { response, parsed };
  }

  return {
    name: 'paystack',
    mode: config.mode,
    label: config.mode === 'live' ? 'Paystack (live)' : 'Paystack (sandbox)',

    async initializePayment(input: InitializePaymentInput): Promise<InitializePaymentResult> {
      try {
        const { response, parsed } = (await request('/transaction/initialize', {
          method: 'POST',
          body: JSON.stringify({
            email: input.email,
            amount: input.amountMinor,
            currency: input.currencyCode,
            reference: input.reference,
            callback_url: input.callbackUrl,
            metadata: input.metadata,
          }),
        })) as { response: Response; parsed: unknown };

        const body = parsed as {
          status?: boolean;
          message?: string;
          data?: { authorization_url?: string };
        } | null;

        if (!response.ok || !body?.status || !body.data?.authorization_url) {
          return {
            ok: false,
            code: 'provider_error',
            message: (body?.message ?? 'The payment provider rejected the request.').slice(0, 300),
          };
        }

        if (!isSafeCheckoutUrl(body.data.authorization_url, config.baseUrl)) {
          return {
            ok: false,
            code: 'provider_error',
            message: 'The payment provider returned an unrecognised checkout address.',
          };
        }

        return { ok: true, authorizationUrl: body.data.authorization_url };
      } catch {
        return {
          ok: false,
          code: 'provider_unavailable',
          message: 'The payment provider could not be reached. Nothing was charged.',
        };
      }
    },

    async verifyPayment(reference: string): Promise<VerifyPaymentResult> {
      try {
        const { response, parsed } = (await request(
          `/transaction/verify/${encodeURIComponent(reference)}`,
          { method: 'GET' },
        )) as { response: Response; parsed: unknown };

        const body = parsed as {
          status?: boolean;
          message?: string;
          data?: {
            id?: number | string;
            reference?: string;
            status?: string;
            amount?: number;
            currency?: string;
          };
        } | null;

        if (!response.ok || !body?.status || !body.data) {
          return {
            ok: false,
            code: 'provider_error',
            message: (
              body?.message ?? 'The payment provider could not verify this reference.'
            ).slice(0, 300),
          };
        }

        const amount = body.data.amount;
        if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
          return {
            ok: false,
            code: 'provider_error',
            message: 'Unusable amount in provider response.',
          };
        }

        return {
          ok: true,
          transaction: {
            reference: body.data.reference ?? reference,
            providerTransactionId: String(body.data.id ?? ''),
            status: mapStatus(body.data.status),
            amountMinor: amount,
            currencyCode: (body.data.currency ?? '').toUpperCase(),
            providerStatus: String(body.data.status ?? 'unknown'),
            metadata: {},
          },
        };
      } catch {
        return {
          ok: false,
          code: 'provider_unavailable',
          message: 'The payment provider could not be reached to verify this payment.',
        };
      }
    },

    parseWebhook(headers: WebhookHeaders, rawBody: string, now: Date): WebhookParseResult {
      const timestamped = headerValue(headers, 'paystack-signature');

      if (config.webhookSecret) {
        if (!timestamped) {
          return { ok: false, reason: 'missing_signature' };
        }
        const parts = timestamped.split(',').map((part) => part.trim());
        const timestamp = parts.find((part) => part.startsWith('t='))?.slice(2);
        const signatures = parts
          .filter((part) => part.startsWith('v1='))
          .map((part) => part.slice(3).split(':').pop() ?? '');

        if (!timestamp || signatures.length === 0 || !/^\d+$/.test(timestamp)) {
          return { ok: false, reason: 'malformed_signature' };
        }
        if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) {
          return { ok: false, reason: 'stale_signature' };
        }

        const expected = createHmac('sha512', config.webhookSecret)
          .update(`${timestamp}.${rawBody}`)
          .digest('hex');

        if (!signatures.some((signature) => safeEqualHex(expected, signature))) {
          return { ok: false, reason: 'signature_mismatch' };
        }
      } else {
        // Legacy scheme: HMAC SHA512 of the raw body, keyed with the secret key.
        const legacy = headerValue(headers, 'x-paystack-signature');
        if (!legacy) {
          return { ok: false, reason: 'missing_signature' };
        }
        const expected = createHmac('sha512', config.secretKey).update(rawBody).digest('hex');
        if (!safeEqualHex(expected, legacy)) {
          return { ok: false, reason: 'signature_mismatch' };
        }
      }

      let body: PaystackWebhookBody | null = null;
      try {
        body = JSON.parse(rawBody) as PaystackWebhookBody;
      } catch {
        return { ok: false, reason: 'malformed_payload' };
      }

      if (!body?.event) {
        return { ok: false, reason: 'missing_event' };
      }

      const transactionId = body.data?.id === undefined ? null : String(body.data.id);
      const reference = body.data?.reference ?? null;

      return {
        ok: true,
        event: {
          eventId: transactionId
            ? `${body.event}:${transactionId}`
            : `${body.event}:${reference ?? 'unknown'}`,
          eventType: body.event,
          reference,
          providerTransactionId: transactionId,
          claimedStatus: mapStatus(body.data?.status),
        },
      };
    },
  };
}
