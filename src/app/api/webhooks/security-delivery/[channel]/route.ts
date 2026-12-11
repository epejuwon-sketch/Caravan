import { NextResponse } from 'next/server';
import { getDb, isDatabaseConfigured } from '@/server/db/client';
import {
  applyReceipt,
  verifyPagerDutyReceipt,
  verifyResendReceipt,
} from '@/modules/olaji/channels/receipts';

export const dynamic = 'force-dynamic';

/**
 * Delivery receipts: `POST /api/webhooks/security-delivery/<channel>`.
 *
 * The raw body is read as text because the signature covers the exact bytes. A
 * receipt is the only way a delivery becomes `delivered`, so an unverified
 * request is refused with a non-2xx status and changes nothing. A provider that
 * offers no signature scheme is not accepted at all: there is no branch here
 * that trusts an unsigned body.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ channel: string }> },
): Promise<Response> {
  const { channel } = await params;

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { status: 'rejected', reason: 'database_unavailable' },
      { status: 503 },
    );
  }

  const rawBody = await request.text();
  if (rawBody.length === 0 || rawBody.length > 200_000) {
    return NextResponse.json({ status: 'rejected', reason: 'invalid_body' }, { status: 400 });
  }

  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const now = new Date();

  const verification =
    channel === 'email'
      ? verifyResendReceipt({
          headers,
          rawBody,
          secret: process.env.RESEND_WEBHOOK_SECRET,
          now,
        })
      : channel === 'pager'
        ? verifyPagerDutyReceipt({
            headers,
            rawBody,
            secret: process.env.PAGERDUTY_WEBHOOK_SECRET,
          })
        : ({ ok: false, status: 404, reason: 'unknown_channel' } as const);

  if (!verification.ok) {
    // Do not echo which secrets are configured; the reason is coarse on purpose.
    return NextResponse.json(
      { status: 'rejected', reason: verification.reason },
      { status: verification.status },
    );
  }

  const outcome = await applyReceipt(getDb(), {
    receipt: verification.receipt,
    rawBody,
    now,
  });

  return NextResponse.json({ status: outcome }, { status: 200 });
}
