import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  ChannelConfigForm,
  ChannelTestForm,
  DestinationForm,
} from '@/components/admin/security-channels';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import { SECURITY_CHANNEL_POLICY } from '@/modules/olaji/alert-routing';
import {
  listChannelsForAdmin,
  myDestinations,
  recentDeliveries,
} from '@/modules/olaji/channels/admin';
import {
  CHANNEL_STATUS_LABELS,
  IMPLEMENTED_PROVIDERS,
  type ChannelStatus,
} from '@/modules/olaji/channels/config';
import { DELIVERY_POLICY } from '@/modules/olaji/channels/delivery';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security channels' };
export const dynamic = 'force-dynamic';

const STATUS_BADGE: Record<ChannelStatus, BadgeVariant> = {
  verified: 'positive',
  configured_unverified: 'warning',
  temporarily_unavailable: 'danger',
  disabled: 'muted',
  not_configured: 'muted',
  not_implemented: 'muted',
};

const STATE_LABELS: Record<string, string> = {
  queued: 'Queued',
  claimed: 'Sending',
  submitted: 'Submitted',
  accepted: 'Provider accepted',
  delivered: 'Delivered (receipt)',
  failed: 'Retrying',
  dead: 'Failed permanently',
  skipped: 'Not sent',
  cancelled: 'Cancelled',
};

export default async function SecurityChannelsPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security channels" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/channels');
  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Security channels</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Outbound notification settings are limited to platform security staff.
        </p>
      </div>
    );
  }

  const db = getDb();
  const [channels, csrfToken, destinations, history] = await Promise.all([
    listChannelsForAdmin(db),
    getCsrfToken(),
    myDestinations(db, viewer.context.actor),
    recentDeliveries(db, { limit: 20 }),
  ]);

  const mayWrite = canWriteSecurity(viewer.context.actor);
  const verifiedByChannel = new Set(
    destinations.filter((entry) => entry.verifiedAt !== null).map((entry) => entry.channel),
  );

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform · Security</p>
        <h1 className="font-display text-3xl text-cream">Security channels</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          Where OLAJI may send an alert outside CARAVAN. A channel is only used when its provider
          has accepted a test message from this console; a saved setting alone never counts as
          connected. Credentials stay in the deployment environment and are never shown here.
        </p>
        <p className="text-xs text-muted">
          Channel policy v{SECURITY_CHANNEL_POLICY.version} · quiet hours{' '}
          {SECURITY_CHANNEL_POLICY.quietHours.startHour}:00–
          {SECURITY_CHANNEL_POLICY.quietHours.endHour}:00{' '}
          {SECURITY_CHANNEL_POLICY.quietHours.timeZone} (urgent alerts are never deferred) · up to{' '}
          {DELIVERY_POLICY.maxAttempts} attempts
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        {channels.map((channel) => (
          <FormSection
            key={channel.channel}
            title={channel.label}
            description={channel.reason}
            actions={
              <Badge variant={STATUS_BADGE[channel.status]}>
                {CHANNEL_STATUS_LABELS[channel.status]}
              </Badge>
            }
          >
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Provider</dt>
                <dd className="mt-1 text-cream">{channel.provider ?? 'None'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Last verified</dt>
                <dd className="mt-1 text-cream">{formatTimestamp(channel.lastVerifiedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Last delivery attempt</dt>
                <dd className="mt-1 text-cream">{formatTimestamp(channel.lastDeliveryAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Last error</dt>
                <dd className="mt-1 break-words text-cream">
                  {channel.lastDeliveryError ?? 'None'}
                </dd>
              </div>
            </dl>

            {channel.channel === 'in_app' || channel.channel === 'push' ? (
              <p className="mt-4 rounded-sm border border-line bg-ink-800 px-4 py-3 text-xs leading-relaxed text-muted">
                {channel.channel === 'in_app'
                  ? 'In-app notifications are written directly to each recipient’s own list. They need no provider, cannot be switched off, and are never deferred.'
                  : 'Web Push needs browser subscriptions and VAPID key management, which this build does not include. It is reported as not implemented rather than shown as available.'}
              </p>
            ) : (
              <div className="mt-5 space-y-5 border-t border-line pt-5">
                {mayWrite ? (
                  <>
                    <ChannelConfigForm
                      csrfToken={csrfToken}
                      channel={channel.channel}
                      channelLabel={channel.label}
                      enabled={channel.enabled}
                      providers={IMPLEMENTED_PROVIDERS[channel.channel].map((value) => ({
                        value,
                        label: value === 'stub' ? 'Development stub (no delivery)' : value,
                      }))}
                      provider={channel.provider}
                      senderIdentity={channel.senderIdentity}
                      disabled={!mayWrite}
                    />
                    <ChannelTestForm
                      csrfToken={csrfToken}
                      channel={channel.channel}
                      channelLabel={channel.label}
                      hasVerifiedDestination={verifiedByChannel.has(
                        channel.channel as 'email' | 'sms' | 'pager',
                      )}
                      disabled={!mayWrite}
                    />
                  </>
                ) : (
                  <p className="text-xs text-muted">
                    Only an administrator can change a channel or send a test message.
                  </p>
                )}
              </div>
            )}
          </FormSection>
        ))}
      </div>

      {mayWrite ? (
        <FormSection
          title="Your own destinations"
          description="A destination must be confirmed before it can receive alerts or a test. The confirmation code is sent to the destination itself and is never shown in this page."
        >
          <div className="grid gap-4 lg:grid-cols-3">
            <DestinationForm
              csrfToken={csrfToken}
              channel="email"
              label="Email"
              placeholder="you@example.org"
              hint="Use an address you control. It is masked everywhere it is displayed."
              masked={destinations.find((entry) => entry.channel === 'email')?.masked ?? null}
              verified={verifiedByChannel.has('email')}
              disabled={!mayWrite}
            />
            <DestinationForm
              csrfToken={csrfToken}
              channel="sms"
              label="SMS"
              placeholder="+2348012345678"
              hint="International form with the country code. A national number has no meaning without one."
              masked={destinations.find((entry) => entry.channel === 'sms')?.masked ?? null}
              verified={verifiedByChannel.has('sms')}
              disabled={!mayWrite}
            />
            <DestinationForm
              csrfToken={csrfToken}
              channel="pager"
              label="Paging"
              placeholder="Routing key"
              hint="A paging service routing key. Confirm it before it is used."
              masked={destinations.find((entry) => entry.channel === 'pager')?.masked ?? null}
              verified={verifiedByChannel.has('pager')}
              disabled={!mayWrite}
            />
          </div>
        </FormSection>
      ) : null}

      <FormSection
        title="Recent outbound messages"
        description="Every message this deployment attempted, with what the provider actually confirmed. “Provider accepted” means the provider took the message; only a verified receipt says delivered."
        actions={
          <Link
            href="/admin/security/on-call"
            className="text-xs text-gold-300 underline-offset-4 hover:underline"
          >
            On-call roster
          </Link>
        }
      >
        {history.length === 0 ? (
          <EmptyState
            title="No outbound messages yet"
            description="Nothing has been attempted. Messages appear here once an alert routes to a channel that is verified."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
                  <th className="py-2 pr-4 font-medium">When</th>
                  <th className="py-2 pr-4 font-medium">Channel</th>
                  <th className="py-2 pr-4 font-medium">State</th>
                  <th className="py-2 pr-4 font-medium">Recipient</th>
                  <th className="py-2 pr-4 font-medium">Alert</th>
                  <th className="py-2 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id} className="border-b border-line/60 align-top">
                    <td className="py-3 pr-4 text-muted">{formatTimestamp(row.createdAt)}</td>
                    <td className="py-3 pr-4 text-cream">{row.channel}</td>
                    <td className="py-3 pr-4">
                      <Badge
                        variant={
                          row.state === 'delivered'
                            ? 'positive'
                            : row.state === 'accepted'
                              ? 'gold'
                              : row.state === 'dead'
                                ? 'danger'
                                : 'muted'
                        }
                      >
                        {STATE_LABELS[row.state] ?? row.state}
                      </Badge>
                    </td>
                    <td className="py-3 pr-4 text-muted-strong">{row.recipientEmail ?? '—'}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-muted">
                      {row.alertReference ?? 'test'}
                    </td>
                    <td className="py-3 text-xs text-muted">
                      {row.lastError ?? row.outcomeNote ?? `${row.attempts} attempt(s)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>
    </div>
  );
}
