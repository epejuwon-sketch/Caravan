import {
  redactProviderMessage,
  type ChannelAdapter,
  type OutboundMessage,
  type SendContext,
  type SendResult,
} from './contract';
import { DEFAULT_PROVIDER_TIMEOUT_MS, isRetryableStatus, postJson, type FetchLike } from './http';

/**
 * Resend transactional email.
 *
 * Documented behaviour used here: `POST /emails` with a Bearer API key and a
 * JSON body of `from`, `to`, `subject`, `text`; a 200 response carries the
 * message `id`. Resend answers with `{ name, message, statusCode }` on failure.
 * An id in a 200 is the provider accepting the message, not a person reading it.
 *
 * Webhooks are signed with Svix headers (`svix-id`, `svix-timestamp`,
 * `svix-signature`) over `"{id}.{timestamp}.{raw body}"`; that verification lives
 * in `receipts.ts`, not here.
 */
export const RESEND_BASE_URL = 'https://api.resend.com';

export type ResendConfig = {
  apiKey: string;
  from: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

export function createResendAdapter(config: ResendConfig): ChannelAdapter {
  const baseUrl = (config.baseUrl ?? RESEND_BASE_URL).replace(/\/+$/, '');
  const fetchImpl = config.fetchImpl ?? fetch;

  return {
    name: 'resend',
    channel: 'email',
    label: 'Resend',
    stub: false,

    async send(message: OutboundMessage, context: SendContext): Promise<SendResult> {
      const outcome = await postJson(
        fetchImpl,
        `${baseUrl}/emails`,
        {
          from: config.from,
          to: [message.to],
          subject: message.subject,
          text: message.body,
        },
        {
          Authorization: `Bearer ${config.apiKey}`,
          'Idempotency-Key': message.idempotencyKey,
        },
        config.timeoutMs ?? context.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      );

      if (outcome.unreachable) {
        return {
          ok: false,
          retryable: true,
          reason: 'The email provider could not be reached. No message was accepted.',
        };
      }

      const body = outcome.body as { id?: unknown; message?: unknown } | null;

      if (outcome.status >= 200 && outcome.status < 300 && typeof body?.id === 'string') {
        return {
          ok: true,
          providerMessageId: body.id,
          providerStatus: `accepted:${outcome.status}`,
        };
      }

      return {
        ok: false,
        retryable: isRetryableStatus(outcome.status),
        reason: redactProviderMessage(
          typeof body?.message === 'string'
            ? body.message
            : `The email provider answered ${outcome.status}.`,
        ),
      };
    },
  };
}
