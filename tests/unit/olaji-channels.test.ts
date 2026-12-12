import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHANNEL_STATUS_LABELS,
  IMPLEMENTED_PROVIDERS,
  isUsable,
  resolveChannel,
  resolveProvider,
  type ChannelRow,
} from '@/modules/olaji/channels/config';
import {
  DESTINATION_CHANNELS,
  MAX_CODE_ATTEMPTS,
  hashCode,
  maskDestination,
  normaliseDestination,
} from '@/modules/olaji/channels/destinations';
import {
  backoffMinutesFor,
  DELIVERY_POLICY,
  idempotencyKey,
  testIdempotencyKey,
} from '@/modules/olaji/channels/delivery';
import { buildAlertMessage } from '@/modules/olaji/channels/messages';
import {
  mapPagerDutyEvent,
  mapResendEvent,
  verifyPagerDutyReceipt,
  verifyResendReceipt,
} from '@/modules/olaji/channels/receipts';
import {
  SECURITY_CHANNEL_POLICY,
  channelPlan,
  deferredUntil,
  isQuietHour,
} from '@/modules/olaji/alert-routing';

/**
 * OLAJI Prompt 5: channels, destinations, delivery policy and receipt checks.
 *
 * These tests cover the rules that decide whether a message is allowed to leave
 * CARAVAN and what a screen may then claim. They are pure: no database, no
 * network, no provider account.
 */

const NOW = new Date('2026-03-10T12:00:00Z');

function channelRow(overrides: Partial<ChannelRow> = {}): ChannelRow {
  return {
    channel: 'email',
    enabled: true,
    provider: 'stub',
    senderIdentity: 'security@caravan.test',
    lastVerifiedAt: NOW,
    lastVerificationError: null,
    lastDeliveryAt: NOW,
    lastDeliveryError: null,
    ...overrides,
  };
}

const STUB_ENV = {
  NODE_ENV: 'test',
  SECURITY_NOTIFY_EMAIL_PROVIDER: 'stub',
  SECURITY_NOTIFY_SMS_PROVIDER: 'stub',
  SECURITY_NOTIFY_PAGER_PROVIDER: 'stub',
};

describe('channel plan', () => {
  it('starts every priority with in-app and never exceeds the bound', () => {
    for (const priority of ['low', 'normal', 'high', 'urgent'] as const) {
      const plan = channelPlan(priority);
      expect(plan[0]).toBe('in_app');
      expect(plan.length).toBeLessThanOrEqual(SECURITY_CHANNEL_POLICY.maxChannelsPerAlert);
    }
  });

  it('escalates the channel mix with priority', () => {
    expect(channelPlan('low')).toEqual(['in_app']);
    expect(channelPlan('normal')).toEqual(['in_app']);
    expect(channelPlan('high')).toEqual(['in_app', 'email']);
    expect(channelPlan('urgent')).toEqual(['in_app', 'email', 'sms', 'pager']);
  });

  it('is versioned, so an old alert records the policy that decided it', () => {
    expect(SECURITY_CHANNEL_POLICY.version).toBeGreaterThanOrEqual(1);
    expect(SECURITY_CHANNEL_POLICY.key).toBe('olaji.notification.channels');
  });
});

describe('quiet hours', () => {
  it('treats the overnight window in Lagos local time as quiet', () => {
    // 23:30 in Lagos (UTC+1) is 22:30 UTC.
    expect(isQuietHour(new Date('2026-03-10T22:30:00Z'))).toBe(true);
    // 07:30 in Lagos is outside 22:00–06:00.
    expect(isQuietHour(new Date('2026-03-10T06:30:00Z'))).toBe(false);
  });

  it('defers a non-urgent external message to the end of the window', () => {
    const quietNow = new Date('2026-03-10T22:30:00Z'); // 23:30 Lagos
    const deferred = deferredUntil('high', 'email', quietNow);
    expect(deferred).not.toBeNull();
    // 06:00 Lagos is 05:00 UTC the next day.
    expect(deferred?.toISOString()).toBe('2026-03-11T05:00:00.000Z');
  });

  it('never defers in-app delivery or an urgent alert', () => {
    const quietNow = new Date('2026-03-10T22:30:00Z');
    expect(deferredUntil('urgent', 'email', quietNow)).toBeNull();
    expect(deferredUntil('high', 'in_app', quietNow)).toBeNull();
  });

  it('does not defer during working hours', () => {
    expect(deferredUntil('high', 'email', NOW)).toBeNull();
  });
});

describe('channel status', () => {
  it('treats in-app as always usable and never a provider question', () => {
    const resolved = resolveChannel('in_app', null, {});
    expect(resolved.status).toBe('verified');
    expect(isUsable(resolved.status)).toBe(true);
    expect(resolved.adapter).toBeNull();
  });

  it('reports Web Push as not implemented rather than available', () => {
    const resolved = resolveChannel('push', channelRow({ channel: 'push' }), STUB_ENV);
    expect(resolved.status).toBe('not_implemented');
    expect(resolved.adapter).toBeNull();
  });

  it('is not configured when the environment provides no provider', () => {
    const resolved = resolveChannel('email', channelRow(), {});
    expect(resolved.status).toBe('not_configured');
    expect(resolved.adapter).toBeNull();
    expect(resolved.reason).toContain('SECURITY_NOTIFY_EMAIL_PROVIDER');
  });

  it('is disabled when the operator has not switched it on', () => {
    const resolved = resolveChannel('email', channelRow({ enabled: false }), STUB_ENV);
    expect(resolved.status).toBe('disabled');
    expect(isUsable(resolved.status)).toBe(false);
  });

  it('is unverified until a test delivery is accepted', () => {
    const resolved = resolveChannel('email', channelRow({ lastVerifiedAt: null }), STUB_ENV);
    expect(resolved.status).toBe('configured_unverified');
    expect(isUsable(resolved.status)).toBe(false);
  });

  it('is temporarily unavailable when the last attempt failed', () => {
    const resolved = resolveChannel(
      'email',
      channelRow({ lastDeliveryError: 'The email provider answered 500.' }),
      STUB_ENV,
    );
    expect(resolved.status).toBe('temporarily_unavailable');
    expect(isUsable(resolved.status)).toBe(false);
  });

  it('refuses a stored provider the environment does not provide', () => {
    const resolved = resolveChannel('email', channelRow({ provider: 'resend' }), STUB_ENV);
    expect(resolved.status).toBe('not_configured');
    expect(resolved.reason).toContain('resend');
    expect(resolved.adapter).toBeNull();
  });

  it('labels every status, so no screen shows a raw key', () => {
    for (const label of Object.values(CHANNEL_STATUS_LABELS)) {
      expect(label.length).toBeGreaterThan(2);
    }
  });
});

describe('provider resolution', () => {
  it('refuses the development stub in production', () => {
    const resolved = resolveProvider('email', {
      NODE_ENV: 'production',
      SECURITY_NOTIFY_EMAIL_PROVIDER: 'stub',
    });
    expect(resolved.ok).toBe(false);
  });

  it('requires every credential a real provider needs', () => {
    const missingKey = resolveProvider('email', {
      SECURITY_NOTIFY_EMAIL_PROVIDER: 'resend',
      SECURITY_NOTIFY_EMAIL_FROM: 'security@caravan.test',
    });
    expect(missingKey.ok).toBe(false);

    const complete = resolveProvider('email', {
      SECURITY_NOTIFY_EMAIL_PROVIDER: 'resend',
      SECURITY_NOTIFY_EMAIL_FROM: 'security@caravan.test',
      RESEND_API_KEY: 're_test',
    });
    expect(complete.ok).toBe(true);
  });

  it('names only providers that are implemented for the channel', () => {
    expect(IMPLEMENTED_PROVIDERS.email).toContain('resend');
    expect(IMPLEMENTED_PROVIDERS.sms).toContain('africastalking');
    expect(IMPLEMENTED_PROVIDERS.pager).toContain('pagerduty');
    expect(IMPLEMENTED_PROVIDERS.push).toEqual([]);
  });
});

describe('destinations', () => {
  it('accepts a plain email address and lower-cases it', () => {
    const result = normaliseDestination('email', '  Reviewer@Example.ORG ');
    expect(result).toEqual({ ok: true, value: 'reviewer@example.org' });
  });

  it('rejects an address with no domain dot', () => {
    expect(normaliseDestination('email', 'reviewer@localhost').ok).toBe(false);
  });

  it('requires an international phone number', () => {
    expect(normaliseDestination('sms', '+2348012345678').ok).toBe(true);
    expect(normaliseDestination('sms', '08012345678').ok).toBe(false);
    expect(normaliseDestination('sms', '+234 801 234 5678').ok).toBe(true);
  });

  it('accepts a routing key and rejects something too short', () => {
    expect(normaliseDestination('pager', 'a'.repeat(32)).ok).toBe(true);
    expect(normaliseDestination('pager', 'short').ok).toBe(false);
  });

  it('masks every channel so a list never exposes a full value', () => {
    expect(maskDestination('email', 'reviewer@example.org')).toBe('re******@example.org');
    expect(maskDestination('sms', '+2348012345678')).not.toBe('+2348012345678');
    expect(maskDestination('pager', 'a'.repeat(32))).not.toBe('a'.repeat(32));
    expect(DESTINATION_CHANNELS).toEqual(['email', 'sms', 'pager']);
  });

  it('hashes a code with the deployment pepper, and a different pepper gives a different hash', () => {
    const first = hashCode('email', 'reviewer@example.org', '123456', {
      SECURITY_NOTIFY_CODE_SECRET: 'pepper-one',
    });
    const same = hashCode('email', 'reviewer@example.org', '123456', {
      SECURITY_NOTIFY_CODE_SECRET: 'pepper-one',
    });
    const other = hashCode('email', 'reviewer@example.org', '123456', {
      SECURITY_NOTIFY_CODE_SECRET: 'pepper-two',
    });

    expect(first).toBe(same);
    expect(other).not.toBe(first);
    expect(first).toHaveLength(64);
    expect(first).not.toContain('123456');
  });

  it('bounds code attempts', () => {
    expect(MAX_CODE_ATTEMPTS).toBeLessThanOrEqual(5);
  });
});

describe('delivery policy', () => {
  it('spaces retries and stops at the attempt bound', () => {
    expect(DELIVERY_POLICY.maxAttempts).toBe(5);
    expect(backoffMinutesFor(1)).toBe(1);
    expect(backoffMinutesFor(2)).toBe(5);
    expect(backoffMinutesFor(3)).toBe(20);
    expect(backoffMinutesFor(4)).toBe(60);
    // The table has no fifth entry: the last value is reused, never NaN.
    expect(backoffMinutesFor(5)).toBe(60);
    expect(backoffMinutesFor(0)).toBe(1);
  });

  it('keys an alert message by alert, channel, generation and recipient', () => {
    const key = idempotencyKey({
      alertId: 'alert-1',
      channel: 'email',
      generation: 2,
      recipientUserId: 'user-1',
    });
    expect(key).toBe('alert:alert-1:email:2:user-1');
    // A different generation is a different message, not a duplicate.
    expect(
      idempotencyKey({
        alertId: 'alert-1',
        channel: 'email',
        generation: 1,
        recipientUserId: 'user-1',
      }),
    ).not.toBe(key);
  });

  it('keys a test message separately from every alert message', () => {
    const key = testIdempotencyKey({
      channel: 'sms',
      userId: 'user-1',
      nonce: '2026-03-10T12:00:00Z',
    });
    expect(key.startsWith('test:sms:user-1:')).toBe(true);
    expect(key).not.toContain('alert:');
  });
});

describe('message content', () => {
  const facts = {
    alertId: '8f1c2f4a-0000-4000-8000-000000000000',
    reference: 'ALERT-000123',
    priority: 'high' as const,
    level: 'high',
    category: 'identity',
    raisedAt: NOW,
  };

  it('carries a reference, a priority and a console link and nothing else', () => {
    const message = buildAlertMessage('email', facts, 'https://caravan.example');
    expect(message.subject).toContain('ALERT-000123');
    expect(message.body).toContain('ALERT-000123');
    expect(message.body).toContain('High');
    expect(message.linkUrl).toBe(
      'https://caravan.example/admin/security/alerts/8f1c2f4a-0000-4000-8000-000000000000',
    );
  });

  it('cannot leak evidence, because it is never given any', () => {
    const message = buildAlertMessage('email', facts, 'https://caravan.example');
    const combined = `${message.subject}\n${message.body}`;
    // No finding explanation, no note, no address, no subject identity.
    expect(combined).not.toMatch(/failed sign-in/i);
    expect(combined).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    expect(combined).not.toContain('@');
    expect(combined).toContain('Evidence and investigation notes are only visible inside CARAVAN.');
  });

  it('keeps an SMS short enough to be one segment', () => {
    const message = buildAlertMessage('sms', facts, 'https://c.example');
    expect(message.body.length).toBeLessThanOrEqual(160);
    expect(message.body).toContain('ALERT-000123');
  });

  it('says plainly that acknowledging in the pager does not close the alert', () => {
    const message = buildAlertMessage('pager', facts, 'https://c.example');
    expect(message.body).toContain('acknowledging in the pager does not close the alert');
  });
});

describe('receipts', () => {
  const secret = 'whsec_' + Buffer.from('super-secret-key-material').toString('base64');
  const rawBody = JSON.stringify({
    type: 'email.delivered',
    data: { email_id: 'msg-1' },
  });

  function svixHeaders(body: string, timestamp: number): Record<string, string> {
    const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const signature = createHmac('sha256', key)
      .update(`evt-1.${timestamp}.${body}`)
      .digest('base64');
    return {
      'svix-id': 'evt-1',
      'svix-timestamp': String(timestamp),
      'svix-signature': `v1,${signature}`,
    };
  }

  it('accepts a correctly signed Resend event', () => {
    const timestamp = Math.floor(NOW.getTime() / 1000);
    const result = verifyResendReceipt({
      headers: svixHeaders(rawBody, timestamp),
      rawBody,
      secret,
      now: NOW,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.outcome).toBe('delivered');
      expect(result.receipt.providerMessageId).toBe('msg-1');
      expect(result.receipt.providerEventId).toBe('evt-1');
    }
  });

  it('rejects a body that changed after signing', () => {
    const timestamp = Math.floor(NOW.getTime() / 1000);
    const result = verifyResendReceipt({
      headers: svixHeaders(rawBody, timestamp),
      rawBody: rawBody.replace('msg-1', 'msg-2'),
      secret,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
  });

  it('rejects a replayed signature outside the timestamp window', () => {
    const stale = Math.floor(NOW.getTime() / 1000) - 3600;
    const result = verifyResendReceipt({
      headers: svixHeaders(rawBody, stale),
      rawBody,
      secret,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('window');
  });

  it('refuses everything when no webhook secret is configured', () => {
    const result = verifyResendReceipt({
      headers: svixHeaders(rawBody, Math.floor(NOW.getTime() / 1000)),
      rawBody,
      secret: undefined,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(503);
  });

  it('verifies a PagerDuty signature over the raw body', () => {
    const body = JSON.stringify({
      event: { id: 'pd-evt-1', event_type: 'incident.trigger', data: { id: 'P1' } },
    });
    const signature = createHmac('sha256', 'pd-secret').update(body).digest('hex');

    const good = verifyPagerDutyReceipt({
      headers: { 'x-pagerduty-signature': `v1=${signature}` },
      rawBody: body,
      secret: 'pd-secret',
    });
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.receipt.outcome).toBe('delivered');

    const bad = verifyPagerDutyReceipt({
      headers: { 'x-pagerduty-signature': `v1=${'0'.repeat(64)}` },
      rawBody: body,
      secret: 'pd-secret',
    });
    expect(bad.ok).toBe(false);
  });

  it('maps provider events to outcomes without inventing certainty', () => {
    expect(mapResendEvent('email.delivered')).toBe('delivered');
    expect(mapResendEvent('email.bounced')).toBe('bounced');
    expect(mapResendEvent('email.opened')).toBe('unknown');
    expect(mapPagerDutyEvent('incident.trigger')).toBe('delivered');
    expect(mapPagerDutyEvent('incident.unacknowledged')).toBe('unknown');
  });
});
