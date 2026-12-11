import type { SecurityChannel } from '@/server/db/schema/security';
import { createAfricaSTalkingAdapter } from './africastalking';
import type { ChannelAdapter, NotificationChannel, ProviderChannel } from './contract';
import { createPagerDutyAdapter } from './pagerduty';
import { createResendAdapter } from './resend';
import { createStubAdapter, type StubAdapter } from './stub';

/**
 * Honest channel status.
 *
 * Six states, because "on" hides three different situations that need different
 * actions from an operator: nothing is wired up, it is wired up but unproven, or
 * it is proven but the provider is currently failing. A database row is never
 * enough to make a channel `verified`; only a test delivery the provider
 * accepted is.
 */
export type ChannelStatus =
  | 'not_implemented'
  | 'not_configured'
  | 'disabled'
  | 'configured_unverified'
  | 'verified'
  | 'temporarily_unavailable';

export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  not_implemented: 'Not implemented',
  not_configured: 'Not configured',
  disabled: 'Disabled',
  configured_unverified: 'Configured, not verified',
  verified: 'Verified',
  temporarily_unavailable: 'Temporarily unavailable',
};

/** Statuses in which the channel may actually be used to send. */
export function isUsable(status: ChannelStatus): boolean {
  return status === 'verified';
}

export type ResolvedChannel = {
  channel: NotificationChannel;
  status: ChannelStatus;
  /** Adapter name, when one is resolvable at all. */
  provider: string | null;
  label: string;
  /** Why the status is what it is. Safe to show; never contains a credential. */
  reason: string;
  adapter: ChannelAdapter | null;
  stub: boolean;
};

export type ChannelRow = Pick<
  SecurityChannel,
  | 'channel'
  | 'enabled'
  | 'provider'
  | 'senderIdentity'
  | 'lastVerifiedAt'
  | 'lastVerificationError'
  | 'lastDeliveryAt'
  | 'lastDeliveryError'
>;

export const IMPLEMENTED_PROVIDERS: Readonly<Record<ProviderChannel, readonly string[]>> = {
  email: ['resend', 'stub'],
  sms: ['africastalking', 'stub'],
  pager: ['pagerduty', 'stub'],
  push: [],
};

export const ALL_CHANNELS: readonly NotificationChannel[] = [
  'in_app',
  'email',
  'sms',
  'pager',
  'push',
];

const ENV_KEYS: Record<ProviderChannel, readonly string[]> = {
  email: ['SECURITY_NOTIFY_EMAIL_PROVIDER', 'RESEND_API_KEY', 'SECURITY_NOTIFY_EMAIL_FROM'],
  sms: ['SECURITY_NOTIFY_SMS_PROVIDER', 'AFRICASTALKING_API_KEY', 'AFRICASTALKING_USERNAME'],
  pager: ['SECURITY_NOTIFY_PAGER_PROVIDER', 'PAGERDUTY_ROUTING_KEY'],
  push: [],
};

export type ProviderResolution =
  { ok: true; adapter: ChannelAdapter } | { ok: false; reason: string };

/**
 * Builds the adapter the environment describes for one channel.
 *
 * Only the environment decides whether credentials exist; only the database
 * decides whether an operator wants the channel on. Neither alone is enough, and
 * this function reads the environment only — it never writes a credential
 * anywhere.
 */
export function resolveProvider(
  channel: ProviderChannel,
  env: Record<string, string | undefined> = process.env,
): ProviderResolution {
  if (channel === 'push') {
    return {
      ok: false,
      reason:
        'Web Push needs VAPID key management and payload encryption, which this build does not include. Nothing is sent.',
    };
  }

  const requested = (env[ENV_KEYS[channel][0]!] ?? '').trim().toLowerCase();

  if (!requested) {
    return {
      ok: false,
      reason: `No ${channel} provider is configured. Set ${ENV_KEYS[channel][0]} to enable one.`,
    };
  }

  if (requested === 'stub') {
    if (env.NODE_ENV === 'production') {
      return {
        ok: false,
        reason: 'The development stub is refused in production, so nothing would be sent.',
      };
    }
    return { ok: true, adapter: createStubAdapter(channel) };
  }

  if (requested === 'resend' && channel === 'email') {
    const apiKey = env.RESEND_API_KEY?.trim();
    const from = env.SECURITY_NOTIFY_EMAIL_FROM?.trim();
    if (!apiKey || !from) {
      return {
        ok: false,
        reason: 'RESEND_API_KEY and SECURITY_NOTIFY_EMAIL_FROM must both be set.',
      };
    }
    return {
      ok: true,
      adapter: createResendAdapter({ apiKey, from, baseUrl: env.RESEND_BASE_URL?.trim() }),
    };
  }

  if (requested === 'africastalking' && channel === 'sms') {
    const apiKey = env.AFRICASTALKING_API_KEY?.trim();
    const username = env.AFRICASTALKING_USERNAME?.trim();
    if (!apiKey || !username) {
      return {
        ok: false,
        reason: 'AFRICASTALKING_API_KEY and AFRICASTALKING_USERNAME must both be set.',
      };
    }
    return {
      ok: true,
      adapter: createAfricaSTalkingAdapter({
        apiKey,
        username,
        senderId: env.AFRICASTALKING_SENDER_ID?.trim() || null,
        baseUrl: env.AFRICASTALKING_BASE_URL?.trim(),
      }),
    };
  }

  if (requested === 'pagerduty' && channel === 'pager') {
    const routingKey = env.PAGERDUTY_ROUTING_KEY?.trim();
    if (!routingKey) {
      return { ok: false, reason: 'PAGERDUTY_ROUTING_KEY is not set.' };
    }
    return {
      ok: true,
      adapter: createPagerDutyAdapter({
        routingKey,
        source: 'CARAVAN OLAJI',
        baseUrl: env.PAGERDUTY_EVENTS_URL?.trim(),
      }),
    };
  }

  return {
    ok: false,
    reason: `The ${channel} provider "${requested}" is not implemented in this build.`,
  };
}

/**
 * Combines the code registry, the environment and the stored row into one
 * status. This is the single place that decides what a screen may claim.
 */
export function resolveChannel(
  channel: NotificationChannel,
  row: ChannelRow | null,
  env: Record<string, string | undefined> = process.env,
): ResolvedChannel {
  if (channel === 'in_app') {
    return {
      channel,
      status: 'verified',
      provider: null,
      label: 'In-app notifications',
      reason:
        'Written by CARAVAN to the recipient’s own notification list. It needs no provider and cannot be switched off.',
      adapter: null,
      stub: false,
    };
  }

  if (channel === 'push') {
    return {
      channel,
      status: 'not_implemented',
      provider: null,
      label: 'Web Push',
      reason:
        'Web Push is not implemented in this build. No browser subscription is stored and nothing is sent.',
      adapter: null,
      stub: false,
    };
  }

  const provider = resolveProvider(channel, env);

  if (!provider.ok) {
    return {
      channel,
      status: 'not_configured',
      provider: row?.provider ?? null,
      label: providerLabel(row?.provider ?? null, channel),
      reason: provider.reason,
      adapter: null,
      stub: false,
    };
  }

  const label = provider.adapter.label;

  if (!row || !row.enabled) {
    return {
      channel,
      status: 'disabled',
      provider: provider.adapter.name,
      label,
      reason: row
        ? 'An administrator has switched this channel off.'
        : 'This channel has never been switched on.',
      adapter: provider.adapter,
      stub: provider.adapter.stub,
    };
  }

  if (row.provider && row.provider !== provider.adapter.name) {
    return {
      channel,
      status: 'not_configured',
      provider: row.provider,
      label,
      reason: `The channel is set to "${row.provider}" but the environment provides "${provider.adapter.name}". Nothing would be sent.`,
      adapter: null,
      stub: false,
    };
  }

  if (!row.lastVerifiedAt) {
    return {
      channel,
      status: 'configured_unverified',
      provider: provider.adapter.name,
      label,
      reason: row.lastVerificationError
        ? `The last test delivery failed: ${row.lastVerificationError}`
        : 'Switched on, but no test delivery has been accepted yet, so it is not used.',
      adapter: provider.adapter,
      stub: provider.adapter.stub,
    };
  }

  // The pipeline clears `last_delivery_error` on every success, so a stored
  // error is always the most recent attempt's outcome.
  if (row.lastDeliveryError) {
    return {
      channel,
      status: 'temporarily_unavailable',
      provider: provider.adapter.name,
      label,
      reason: `The last delivery attempt failed: ${row.lastDeliveryError}`,
      adapter: provider.adapter,
      stub: provider.adapter.stub,
    };
  }

  return {
    channel,
    status: 'verified',
    provider: provider.adapter.name,
    label,
    reason: provider.adapter.stub
      ? 'Verified against the development stub. Nothing leaves this machine.'
      : 'Verified: a test delivery was accepted by the provider.',
    adapter: provider.adapter,
    stub: provider.adapter.stub,
  };
}

function providerLabel(provider: string | null, channel: ProviderChannel): string {
  if (!provider) return channel === 'pager' ? 'On-call paging' : channel.toUpperCase();
  if (provider === 'resend') return 'Resend';
  if (provider === 'africastalking') return "Africa's Talking";
  if (provider === 'pagerduty') return 'PagerDuty';
  if (provider === 'stub') return 'Development stub';
  return provider;
}

/** Only for tests that need to drive the stub through the real pipeline. */
export function isStubAdapter(adapter: ChannelAdapter | null): adapter is StubAdapter {
  return adapter !== null && adapter.stub && 'setBehaviour' in adapter;
}
