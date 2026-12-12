import {
  redactProviderMessage,
  type ChannelAdapter,
  type OutboundMessage,
  type SendContext,
  type SendResult,
} from './contract';
import { DEFAULT_PROVIDER_TIMEOUT_MS, isRetryableStatus, postForm, type FetchLike } from './http';

/**
 * Africa's Talking SMS.
 *
 * Documented behaviour used here: `POST /version1/messaging` with `apiKey` and
 * `Accept: application/json` headers and a form body of `username`, `to`,
 * `message` and optionally `from` (a registered sender id). The response carries
 * `SMSMessageData.Recipients[]`, each with `status`, `number`, `messageId` and
 * `cost`. `Success` is the provider accepting the message for delivery; the
 * handset receiving it is only known from a delivery report webhook, which this
 * adapter does not claim to have.
 *
 * Chosen for a Nigeria-first deployment: it is a regional gateway with Nigerian
 * sender-id registration. A different gateway is a new adapter, not a config
 * value.
 */
export const AFRICASTALKING_BASE_URL = 'https://api.africastalking.com';

export type AfricaSTalkingConfig = {
  apiKey: string;
  username: string;
  /** Registered alphanumeric sender id. Omitted when the account has none. */
  senderId?: string | null;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

type AfricaSTalkingBody = {
  SMSMessageData?: {
    Message?: string;
    Recipients?: { status?: string; number?: string; messageId?: string; cost?: string }[];
  };
};

export function createAfricaSTalkingAdapter(config: AfricaSTalkingConfig): ChannelAdapter {
  const baseUrl = (config.baseUrl ?? AFRICASTALKING_BASE_URL).replace(/\/+$/, '');
  const fetchImpl = config.fetchImpl ?? fetch;

  return {
    name: 'africastalking',
    channel: 'sms',
    label: "Africa's Talking",
    stub: false,

    async send(message: OutboundMessage, context: SendContext): Promise<SendResult> {
      const form: Record<string, string> = {
        username: config.username,
        to: message.to,
        message: message.body,
      };
      if (config.senderId) form.from = config.senderId;

      const outcome = await postForm(
        fetchImpl,
        `${baseUrl}/version1/messaging`,
        form,
        { apiKey: config.apiKey },
        config.timeoutMs ?? context.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      );

      if (outcome.unreachable) {
        return {
          ok: false,
          retryable: true,
          reason: 'The SMS gateway could not be reached. No message was accepted.',
        };
      }

      const body = outcome.body as AfricaSTalkingBody | null;
      const recipient = body?.SMSMessageData?.Recipients?.[0];

      if (outcome.status >= 200 && outcome.status < 300 && recipient) {
        const status = String(recipient.status ?? 'unknown');
        if (/^(success|sent)$/i.test(status)) {
          return {
            ok: true,
            providerMessageId: recipient.messageId ?? null,
            providerStatus: `accepted:${status.toLowerCase()}`,
          };
        }
        // A per-recipient failure is the gateway rejecting this number, not a
        // transient outage: retrying the same number cannot help.
        return {
          ok: false,
          retryable: false,
          reason: redactProviderMessage(
            `${status} for the configured number${
              body?.SMSMessageData?.Message ? `: ${body.SMSMessageData.Message}` : ''
            }`,
          ),
        };
      }

      return {
        ok: false,
        retryable: isRetryableStatus(outcome.status),
        reason: redactProviderMessage(
          body?.SMSMessageData?.Message ?? `The SMS gateway answered ${outcome.status}.`,
        ),
      };
    },
  };
}
