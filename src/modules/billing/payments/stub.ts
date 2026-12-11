import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  headerValue,
  type InitializePaymentInput,
  type InitializePaymentResult,
  type PaymentProvider,
  type VerifyPaymentResult,
  type VerifiedTransaction,
  type WebhookHeaders,
  type WebhookParseResult,
} from './contract';

/**
 * A local sandbox adapter for tests and development.
 *
 * It never contacts a network, never moves money and cannot run in production
 * (see `resolvePaymentProvider`). A transaction only exists after a test calls
 * `settle`, which is how a "provider confirmed this" state is simulated without
 * pretending a real payment happened.
 */
type StubWebhookBody = {
  id?: string;
  type?: string;
  reference?: string;
  transactionId?: string;
  status?: 'success' | 'failed' | 'pending' | 'reversed';
  timestamp?: number;
};

export type StubProvider = PaymentProvider & {
  settle(
    reference: string,
    settlement: {
      amountMinor: number;
      currencyCode: string;
      status?: 'success' | 'failed' | 'pending' | 'reversed';
      providerTransactionId?: string;
    },
  ): void;
  /** Sign a webhook body the way a provider would. */
  sign(rawBody: string): string;
};

export function createStubProvider(options: {
  secret: string;
  /** Simulated provider latency; zero in tests. */
  timeoutMs?: number;
}): StubProvider {
  const settlements = new Map<string, VerifiedTransaction>();
  let counter = 0;

  function verify(reference: string): VerifyPaymentResult {
    const settled = settlements.get(reference);
    if (!settled) {
      return {
        ok: true,
        transaction: {
          reference,
          providerTransactionId: '',
          status: 'pending',
          amountMinor: 0,
          currencyCode: '',
          providerStatus: 'pending',
          metadata: {},
        },
      };
    }
    return { ok: true, transaction: settled };
  }

  return {
    name: 'stub',
    mode: 'sandbox',
    label: 'Sandbox stub (no money moves)',

    async initializePayment(input: InitializePaymentInput): Promise<InitializePaymentResult> {
      if (!input.reference || input.amountMinor <= 0) {
        return { ok: false, code: 'provider_error', message: 'Invalid sandbox payment request.' };
      }
      // No hosted checkout exists in the stub: the attempt stays pending until a
      // test settles it. Nothing is redirected and nothing is charged.
      return { ok: true, authorizationUrl: null };
    },

    async verifyPayment(reference: string): Promise<VerifyPaymentResult> {
      return verify(reference);
    },

    parseWebhook(headers: WebhookHeaders, rawBody: string, now: Date): WebhookParseResult {
      const signature = headerValue(headers, 'x-stub-signature');
      if (!signature) return { ok: false, reason: 'missing_signature' };

      const expected = createHmac('sha256', options.secret).update(rawBody).digest('hex');
      const received = Buffer.from(signature, 'hex');
      const expectedBuffer = Buffer.from(expected, 'hex');
      if (
        received.length !== expectedBuffer.length ||
        received.length === 0 ||
        !timingSafeEqual(received, expectedBuffer)
      ) {
        return { ok: false, reason: 'signature_mismatch' };
      }

      let body: StubWebhookBody | null = null;
      try {
        body = JSON.parse(rawBody) as StubWebhookBody;
      } catch {
        return { ok: false, reason: 'malformed_payload' };
      }

      if (!body?.id || !body.type) {
        return { ok: false, reason: 'missing_event' };
      }

      // The stub signs a timestamp so tests can exercise the replay window.
      if (typeof body.timestamp === 'number') {
        if (Math.abs(now.getTime() / 1000 - body.timestamp) > 300) {
          return { ok: false, reason: 'stale_signature' };
        }
      }

      return {
        ok: true,
        event: {
          eventId: body.id,
          eventType: body.type,
          reference: body.reference ?? null,
          providerTransactionId: body.transactionId ?? null,
          claimedStatus: body.status ?? null,
        },
      };
    },

    settle(reference, settlement) {
      counter += 1;
      settlements.set(reference, {
        reference,
        providerTransactionId: settlement.providerTransactionId ?? `stub_tx_${counter}`,
        status: settlement.status ?? 'success',
        amountMinor: settlement.amountMinor,
        currencyCode: settlement.currencyCode,
        providerStatus: settlement.status ?? 'success',
        metadata: {},
      });
    },

    sign(rawBody: string): string {
      return createHmac('sha256', options.secret).update(rawBody).digest('hex');
    },
  };
}
