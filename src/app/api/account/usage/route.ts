import { NextResponse } from 'next/server';
import { loadUsageSummary } from '@/modules/billing/allowances';
import { loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/account/usage
 *
 * The signed-in person's own allowances. The organisation figure is included
 * only when `organisationId` names an organisation the caller belongs to; the
 * membership check happens inside `resolvePlanContexts`, and an unaffiliated id
 * simply yields the personal view. No id in the query string can widen access.
 */
export async function GET(request: Request): Promise<Response> {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return NextResponse.json({ error: 'Usage is unavailable.' }, { status: 503 });
  }
  if (viewer.status === 'anonymous') {
    return NextResponse.json({ error: 'Sign in to read your usage.' }, { status: 401 });
  }

  const organisationId = new URL(request.url).searchParams.get('organisationId');
  if (organisationId && !UUID.test(organisationId)) {
    return NextResponse.json({ error: 'Unknown organisation.' }, { status: 400 });
  }

  const membership = organisationId
    ? viewer.context.actor.memberships.find((entry) => entry.organisationId === organisationId)
    : undefined;
  if (organisationId && !membership) {
    return NextResponse.json({ error: 'Unknown organisation.' }, { status: 404 });
  }

  const summary = await loadUsageSummary(getDb(), {
    userId: viewer.context.actor.userId,
    organisationId: organisationId ?? null,
  });

  return NextResponse.json({
    scope: summary.scope,
    plan: {
      code: summary.organisation?.plan.code ?? summary.personal.plan.code,
      name: summary.organisation?.plan.name ?? summary.personal.plan.name,
      fromSubscription: summary.organisation?.fromSubscription ?? summary.personal.fromSubscription,
    },
    items: summary.items.map((item) => ({
      metric: item.metric,
      used: item.used,
      limit: item.limit === undefined ? null : item.limit,
      included: item.limit !== undefined,
      remaining: item.remaining,
      periodStart: item.periodStart.toISOString(),
      periodEnd: item.periodEnd.toISOString(),
      derived: item.derived,
    })),
  });
}
