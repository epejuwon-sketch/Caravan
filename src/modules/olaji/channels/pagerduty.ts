import {
  redactProviderMessage,
  type ChannelAdapter,
  type OutboundMessage,
  type SendContext,
  type SendResult,
} from './contract';
import { DEFAULT_PROVIDER_TIMEOUT_MS, isRetryableStatus, postJson, type FetchLike } from './http';

/**
 * PagerDuty Events API v2.
 *
 * Documented behaviour used here: `POST /v2/enqueue` with a JSON body of
 * `routing_key`, `event_action: "trigger"`, `dedup_key` and a `payload` carrying
 * `summary`, `source` and `severity` (one of `critical`, `error`, `warning`,
 * `info`). A 202 response carries `status: "success"` and echoes `dedup_key`.
 *
 * `dedup_key` is the delivery's idempotency key, so a retried request updates
 * the same incident instead of paging twice. Acceptance means PagerDuty created
 * the incident; it does not mean a person acknowledged it, and nothing here
 * claims that.
 */
export const PAGERDUTY_EVENTS_URL = 'https://events.pagerduty.com/v2/enqueue';

export type PagerDutyConfig = {
  routingKey: string;
  /** Shown as the incident source, e.g. "CARAVAN OLAJI". */
  source: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

export function createPagerDutyAdapter(config: PagerDutyConfig): ChannelAdapter {
  const url = config.baseUrl ?? PAGERDUTY_EVENTS_URL;
  const fetchImpl = config.fetchImpl ?? fetch;

  return {
    name: 'pagerduty',
    channel: 'pager',
    label: 'PagerDuty',
    stub: false,

    async send(message: OutboundMessage, context: SendContext): Promise<SendResult> {
      const outcome = await postJson(
        fetchImpl,
        url,
        {
          routing_key: config.routingKey,
          event_action: 'trigger',
          dedup_key: message.idempotencyKey,
          payload: {
            summary: message.subject,
            source: config.source,
            severity: message.severity ?? 'error',
            custom_details: { reference: message.reference, link: message.linkUrl },
          },
        },
        {},
        config.timeoutMs ?? context.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      );

      if (outcome.unreachable) {
        return {
          ok: false,
          retryable: true,
          reason: 'The paging provider could not be reached. No page was created.',
        };
      }

      const body = outcome.body as {
        status?: unknown;
        message?: unknown;
        dedup_key?: unknown;
      } | null;

      if (
        outcome.status >= 200 &&
        outcome.status < 300 &&
        typeof body?.status === 'string' &&
        body.status === 'success'
      ) {
        return {
          ok: true,
          providerMessageId:
            typeof body.dedup_key === 'string' ? body.dedup_key : message.idempotencyKey,
          providerStatus: `accepted:${outcome.status}`,
        };
      }

      return {
        ok: false,
        retryable: isRetryableStatus(outcome.status),
        reason: redactProviderMessage(
          typeof body?.message === 'string'
            ? body.message
            : `The paging provider answered ${outcome.status}.`,
        ),
      };
    },
  };
}
