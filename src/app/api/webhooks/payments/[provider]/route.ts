import { NextResponse } from 'next/server';
import { isDatabaseConfigured } from '@/server/db/client';
import { getDb } from '@/server/db/client';
import { resolvePaymentProvider } from '@/modules/billing/payments/config';
import { processPaymentWebhook } from '@/modules/billing/payments/webhooks';

export const dynamic = 'force-dynamic';

/**
 * Provider webhook endpoint: `POST /api/webhooks/payments/<provider>`.
 *
 * The raw body is read as text because the signature covers the exact bytes. Any
 * failure answers with a non-2xx status so the provider retries, and nothing is
 * granted: the subscription only changes after a server-side verification.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider: providerSlug } = await params;

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { status: 'rejected', reason: 'database_unavailable' },
      { status: 503 },
    );
  }

  const resolved = resolvePaymentProvider();
  if (!resolved.ok) {
    return NextResponse.json({ status: 'rejected', reason: resolved.reason }, { status: 503 });
  }

  if (resolved.provider.name !== providerSlug) {
    // Do not reveal which providers are configured.
    return NextResponse.json({ status: 'rejected', reason: 'unknown_provider' }, { status: 404 });
  }

  const rawBody = await request.text();
  if (rawBody.length === 0 || rawBody.length > 200_000) {
    return NextResponse.json({ status: 'rejected', reason: 'invalid_body' }, { status: 400 });
  }

  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const outcome = await processPaymentWebhook(getDb(), {
    provider: resolved.provider,
    headers,
    rawBody,
    now: new Date(),
  });

  const status =
    outcome.status === 'processed' || outcome.status === 'duplicate'
      ? 200
      : outcome.status === 'ignored'
        ? 202
        : 400;

  return NextResponse.json(
    { status: outcome.status, reason: 'reason' in outcome ? outcome.reason : null },
    { status },
  );
}
