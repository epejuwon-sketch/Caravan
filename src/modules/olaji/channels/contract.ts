/**
 * The outbound notification adapter contract.
 *
 * An adapter is the only code that talks to a provider. It receives a message
 * that is already reduced to the minimum, returns what the provider actually
 * said, and never touches the database or decides whether anything was
 * delivered. "Accepted" means the provider took responsibility for a message;
 * only a verified receipt can ever mean "delivered".
 */

export type NotificationChannel = 'in_app' | 'email' | 'sms' | 'push' | 'pager';

/** Channels an adapter can serve. `in_app` is written by CARAVAN itself. */
export type ProviderChannel = Exclude<NotificationChannel, 'in_app'>;

export type OutboundMessage = {
  /** Destination as configured and verified: an address, number or routing key. */
  to: string;
  /** One line, e.g. "Security alert ALERT-000123 (High priority)". */
  subject: string;
  /** Plain text. Built from stored alert fields only; never contains evidence. */
  body: string;
  /** Alert reference, so a provider-side dedup key is stable across retries. */
  reference: string;
  /** Stable per alert, channel, generation and recipient. */
  idempotencyKey: string;
  /** Absolute URL back into the authenticated console. Grants nothing by itself. */
  linkUrl: string;
  /** Optional urgency hint for providers that take one (paging). */
  severity?: 'critical' | 'error' | 'warning' | 'info';
};

export type SendResult =
  | {
      ok: true;
      /** The provider's own id for this message, when it returns one. */
      providerMessageId: string | null;
      /** The provider's own status string, kept verbatim for reconciliation. */
      providerStatus: string;
    }
  | {
      ok: false;
      /**
       * True when the same request may succeed later (timeout, 429, 5xx). False
       * when the provider rejected the request itself (401, 422, bad address).
       */
      retryable: boolean;
      /** Safe, bounded, secret-free explanation. */
      reason: string;
    };

export type SendContext = {
  /** Provider timeout in milliseconds. */
  timeoutMs: number;
  now: Date;
};

export interface ChannelAdapter {
  readonly name: string;
  readonly channel: ProviderChannel;
  /** Human label for honest status copy, e.g. "Resend". */
  readonly label: string;
  /** True when the adapter is a local stub and nothing leaves the machine. */
  readonly stub: boolean;
  send(message: OutboundMessage, context: SendContext): Promise<SendResult>;
}

/** Provider failures are recorded verbatim only after this bound. */
export const MAX_REASON_LENGTH = 300;

export function safeReason(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text) return fallback;
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 1)}…` : text;
}

/**
 * Reads a provider error message without trusting its shape, and without letting
 * a credential through. A provider that echoes a request header into an error is
 * a real failure mode, so anything resembling a key is removed before storage.
 */
export function redactProviderMessage(value: unknown): string {
  const text = safeReason(value, 'The provider rejected the request without a message.');
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 <redacted>')
    .replace(/\b(?:re|sk|key|token|secret)[-_][A-Za-z0-9_-]{8,}/gi, '<redacted>');
}
