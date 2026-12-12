import { NextResponse } from 'next/server';
import { buildExport, parseExportReport } from '@/modules/analytics/exports';
import { parseAnalyticsRange } from '@/modules/analytics/range';
import { EntitlementRequiredError, requireOrganisationEntitlement } from '@/modules/billing/gates';
import { loadViewer } from '@/modules/identity/current-user';
import { findOrganisationBySlug } from '@/modules/organisations/service';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

/**
 * Authorised CSV download. The session is checked here, then the report builder
 * checks the organisation or provider scope. Nothing is streamed before both
 * checks pass.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ report: string }> },
): Promise<Response> {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return NextResponse.json({ error: 'Storage is not configured.' }, { status: 503 });
  }
  if (viewer.status === 'anonymous') {
    return NextResponse.json({ error: 'Sign in to download a report.' }, { status: 401 });
  }

  const { report: rawReport } = await params;
  const report = parseExportReport(rawReport);
  if (!report) {
    return NextResponse.json({ error: 'Unknown report.' }, { status: 404 });
  }

  const url = new URL(request.url);
  const { range, error } = parseAnalyticsRange({
    preset: url.searchParams.get('preset'),
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    timezone: url.searchParams.get('timezone'),
  });
  if (error) {
    return NextResponse.json({ error }, { status: 400 });
  }

  const db = getDb();
  const organisationSlug = url.searchParams.get('organisation');

  // Bulk export of an organisation's own data is the paid capability. Reading
  // the same figures on the analytics page stays free to members.
  if (organisationSlug) {
    const organisation = await findOrganisationBySlug(db, organisationSlug);
    if (organisation) {
      try {
        await requireOrganisationEntitlement(db, {
          actor: viewer.context.actor,
          organisationId: organisation.id,
          entitlement: 'organisation.reporting',
        });
      } catch (error) {
        if (error instanceof EntitlementRequiredError) {
          return NextResponse.json(
            {
              error: 'Organisation reporting exports are included from the Business plan.',
              upgradeTo: error.upgradeTo,
            },
            { status: 402 },
          );
        }
        throw error;
      }
    }
  }

  const result = await buildExport(db, {
    actor: viewer.context.actor,
    report,
    range,
    organisationSlug,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return new Response(result.csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${result.fileName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
