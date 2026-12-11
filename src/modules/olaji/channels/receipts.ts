import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { securityDeliveries, securityDeliveryReceipts } from '@/server/db/schema';
import type { SecurityReceiptOutcome } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import type { NotificationChannel } from './contract';
import { bodyDigest } from './destinations';

/**
 * Provider delivery receipts.
 *
 * A receipt is the only thing that can move a delivery to `delivered`. Three
 * rules hold here:
 *
 * 1. Nothing is trusted before the signature is checked over the *raw* body.
 * 2. A provider with no signature scheme is not accepted at all. A callback
 *    endpoint that anyone can post to is a way to forge "delivered".
 * 3. The provider's event id is the unique key, so a replay changes nothing.
 *
 * What "delivered" means differs per provider and is stated honestly in the
 * console: for email it is the receiving server accepting the message, for a
 * pager it is the incident existing. Neither is a person having read anything.
 */

export type VerifiedReceipt = {
  channel: NotificationChannel;
  provider: string;
  providerEventId: string;
  outcome: SecurityReceiptOutcome;
  rawStatus: string;
  /** The provider's id for the message this receipt is about, when it has one. */
  providerMessageId: string | null;
};

export type ReceiptVerification =
  { ok: true; receipt: VerifiedReceipt } | { ok: false; status: 400 | 401 | 503; reason: string };

const TIMESTAMP_TOLERANCE_SECONDS = 300;

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function headerValue(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  return headers[name] ?? headers[name.toLowerCase()];
}

/**
 * Resend signs through Svix: `svix-signature` holds one or more `v1,<base64>`
 * entries over `"{svix-id}.{svix-timestamp}.{raw body}"`, keyed with the base64
 * secret after `whsec_`. The timestamp is checked so a captured request cannot
 * be replayed later.
 */
export function verifyResendReceipt(input: {
  headers: Record<string, string | undefined>;
  rawBody: string;
  secret: string | undefined;
  now: Date;
}): ReceiptVerification {
  const secret = input.secret?.trim();
  if (!secret) {
    return {
      ok: false,
      status: 503,
      reason: 'RESEND_WEBHOOK_SECRET is not set, so receipts cannot be verified.',
    };
  }

  const id = headerValue(input.headers, 'svix-id');
  const timestamp = headerValue(input.headers, 'svix-timestamp');
  const signature = headerValue(input.headers, 'svix-signature');

  if (!id || !timestamp || !signature) {
    return { ok: false, status: 401, reason: 'Missing Svix signature headers.' };
  }

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) {
    return { ok: false, status: 401, reason: 'Unreadable signature timestamp.' };
  }
  if (Math.abs(input.now.getTime() / 1000 - seconds) > TIMESTAMP_TOLERANCE_SECONDS) {
    return { ok: false, status: 401, reason: 'Signature timestamp is outside the allowed window.' };
  }

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${input.rawBody}`).digest();

  const provided = signature
    .split(' ')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1,'))
    .map((part) => Buffer.from(part.slice(3), 'base64'));

  if (!provided.some((candidate) => safeEqual(expected, candidate))) {
    return { ok: false, status: 401, reason: 'Signature does not match the request body.' };
  }

  let parsed: { type?: unknown; data?: { email_id?: unknown } };
  try {
    parsed = JSON.parse(input.rawBody) as typeof parsed;
  } catch {
    return { ok: false, status: 400, reason: 'The body is not valid JSON.' };
  }

  const type = typeof parsed.type === 'string' ? parsed.type : 'unknown';
  const emailId = typeof parsed.data?.email_id === 'string' ? parsed.data.email_id : null;

  return {
    ok: true,
    receipt: {
      channel: 'email',
      provider: 'resend',
      providerEventId: id,
      outcome: mapResendEvent(type),
      rawStatus: type.slice(0, 200),
      providerMessageId: emailId,
    },
  };
}

export function mapResendEvent(type: string): SecurityReceiptOutcome {
  if (type === 'email.delivered') return 'delivered';
  if (type === 'email.bounced' || type === 'email.failed' || type === 'email.suppressed') {
    return 'bounced';
  }
  return 'unknown';
}

/**
 * PagerDuty signs `v1=<hex hmac-sha256 of the raw body>` with the webhook
 * secret. There is no timestamp in the signed content, so replay protection is
 * the provider event id: a second copy of the same event changes nothing.
 */
export function verifyPagerDutyReceipt(input: {
  headers: Record<string, string | undefined>;
  rawBody: string;
  secret: string | undefined;
}): ReceiptVerification {
  const secret = input.secret?.trim();
  if (!secret) {
    return {
      ok: false,
      status: 503,
      reason: 'PAGERDUTY_WEBHOOK_SECRET is not set, so receipts cannot be verified.',
    };
  }

  const header = headerValue(input.headers, 'x-pagerduty-signature');
  if (!header) return { ok: false, status: 401, reason: 'Missing PagerDuty signature header.' };

  const expected = createHmac('sha256', secret).update(input.rawBody).digest();
  const provided = header
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1='))
    .map((part) => Buffer.from(part.slice(3), 'hex'));

  if (!provided.some((candidate) => safeEqual(expected, candidate))) {
    return { ok: false, status: 401, reason: 'Signature does not match the request body.' };
  }

  let parsed: { event?: { id?: unknown; event_type?: unknown; data?: { id?: unknown } } };
  try {
    parsed = JSON.parse(input.rawBody) as typeof parsed;
  } catch {
    return { ok: false, status: 400, reason: 'The body is not valid JSON.' };
  }

  const eventId = parsed.event?.id;
  const eventType = parsed.event?.event_type;
  if (typeof eventId !== 'string' || typeof eventType !== 'string') {
    return { ok: false, status: 400, reason: 'The body has no event identity.' };
  }

  return {
    ok: true,
    receipt: {
      channel: 'pager',
      provider: 'pagerduty',
      providerEventId: eventId,
      outcome: mapPagerDutyEvent(eventType),
      rawStatus: eventType.slice(0, 200),
      providerMessageId: typeof parsed.event?.data?.id === 'string' ? parsed.event.data.id : null,
    },
  };
}

export function mapPagerDutyEvent(type: string): SecurityReceiptOutcome {
  // `incident.trigger` means PagerDuty created the incident: the strongest
  // evidence it can give that the page exists. It is not a human waking up.
  if (type === 'incident.trigger' || type === 'incident.triggered') return 'delivered';
  if (type === 'incident.acknowledged' || type === 'incident.resolved') return 'delivered';
  return 'unknown';
}

export type ApplyReceiptResult = 'applied' | 'duplicate' | 'unmatched';

/**
 * Stores a verified receipt and, when it matches a delivery, moves that delivery
 * on. An unmatched receipt is still stored: the provider did tell us something,
 * and losing it would make reconciliation impossible.
 */
export async function applyReceipt(
  db: AppDatabase,
  input: { receipt: VerifiedReceipt; rawBody: string; now?: Date },
): Promise<ApplyReceiptResult> {
  const now = input.now ?? new Date();
  const { receipt } = input;

  const [delivery] = receipt.providerMessageId
    ? await db
        .select({ id: securityDeliveries.id })
        .from(securityDeliveries)
        .where(
          and(
            eq(securityDeliveries.channel, receipt.channel),
            eq(securityDeliveries.providerMessageId, receipt.providerMessageId),
          ),
        )
        .limit(1)
    : [];

  const inserted = await db
    .insert(securityDeliveryReceipts)
    .values({
      channel: receipt.channel,
      provider: receipt.provider,
      providerEventId: receipt.providerEventId,
      deliveryId: delivery?.id ?? null,
      outcome: receipt.outcome,
      rawStatus: receipt.rawStatus,
      payloadDigest: bodyDigest(input.rawBody),
      receivedAt: now,
    })
    .onConflictDoNothing({
      target: [securityDeliveryReceipts.channel, securityDeliveryReceipts.providerEventId],
    })
    .returning({ id: securityDeliveryReceipts.id });

  if (inserted.length === 0) return 'duplicate';
  if (!delivery) return 'unmatched';

  if (receipt.outcome === 'delivered') {
    await db
      .update(securityDeliveries)
      .set({ state: 'delivered', deliveredAt: now, updatedAt: now })
      .where(eq(securityDeliveries.id, delivery.id));
  } else if (receipt.outcome === 'bounced' || receipt.outcome === 'failed') {
    await db
      .update(securityDeliveries)
      .set({
        state: 'dead',
        deadAt: now,
        lastError: `The provider reported ${receipt.rawStatus} after accepting the message.`,
        updatedAt: now,
      })
      .where(eq(securityDeliveries.id, delivery.id));
  }

  await recordAuditEvent(db, {
    actorType: 'system',
    action: 'security.delivery.receipt',
    entityType: 'security_delivery',
    entityId: delivery.id,
    metadata: {
      channel: receipt.channel,
      provider: receipt.provider,
      outcome: receipt.outcome,
    },
  });

  return 'applied';
}
