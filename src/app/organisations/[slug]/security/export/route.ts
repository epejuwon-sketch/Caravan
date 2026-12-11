import { recordAuditEvent } from '@/modules/audit/audit';
import { EntitlementRequiredError, requireOrganisationEntitlement } from '@/modules/billing/gates';
import { getRequestMeta, loadViewer } from '@/modules/identity/current-user';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { buildOrganisationSecurityReport } from '@/modules/olaji/organisation/console';
import { csvCell } from '@/modules/olaji/organisation/csv';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

/**
 * Downloads the organisation's own security summary.
 *
 * Aggregates only: counts by category, level, status, state and target. No row
 * names a person, an account, a document, a case or another organisation, so the
 * file cannot be used to reconstruct a subject. The download itself is audited.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'anonymous' || viewer.status === 'unconfigured') {
    return new Response('Sign in to download this report.', { status: 401 });
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(
    db,
    viewer.context.actor,
    slug,
    'org.security.read',
  );
  if (!organisation) {
    // Same answer for "no such organisation" and "not a member".
    return new Response('Not found.', { status: 404 });
  }

  // Viewing the console stays free to members; downloading the report is the
  // paid capability on Enterprise and above.
  try {
    await requireOrganisationEntitlement(db, {
      actor: viewer.context.actor,
      organisationId: organisation.id,
      entitlement: 'audit.export',
    });
  } catch (error) {
    if (error instanceof EntitlementRequiredError) {
      return new Response(
        'Downloading this report is included from the Enterprise plan. Viewing the security console is unaffected.',
        { status: 402, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    throw error;
  }

  const report = await buildOrganisationSecurityReport(db, {
    actor: viewer.context.actor,
    organisationId: organisation.id,
    organisationName: organisation.name,
  });

  const meta = await getRequestMeta();
  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: viewer.context.actor.userId,
    action: 'organisation.security_report.exported',
    entityType: 'organisation',
    entityId: organisation.id,
    organisationId: organisation.id,
    ipHash: meta.ipHash ?? null,
    metadata: {
      findings: report.findings.total,
      events: report.events.total,
      cases: report.cases.total,
      alerts: report.alerts.total,
    },
  });

  const lines: string[] = [
    ['section', 'key', 'count'].map(csvCell).join(','),
    ['report', 'organisation', report.organisationName].map(csvCell).join(','),
    ['report', 'generated_at', report.generatedAt.toISOString()].map(csvCell).join(','),
    ['report', 'note', 'Aggregates only. No subject, case or other organisation is identified.']
      .map(csvCell)
      .join(','),
  ];

  const section = (name: string, rows: { key: string; count: number }[]) => {
    for (const row of rows) {
      lines.push([name, row.key, row.count].map(csvCell).join(','));
    }
  };

  section(
    'events_by_category',
    report.events.byCategory.map((r) => ({ key: r.category, count: r.count })),
  );
  section(
    'findings_by_level',
    report.findings.byLevel.map((r) => ({ key: r.level, count: r.count })),
  );
  section(
    'findings_by_status',
    report.findings.byStatus.map((r) => ({ key: r.status, count: r.count })),
  );
  section(
    'cases_by_status',
    report.cases.byStatus.map((r) => ({ key: r.status, count: r.count })),
  );
  section(
    'alerts_by_state',
    report.alerts.byState.map((r) => ({ key: r.state, count: r.count })),
  );
  section(
    'sla_by_state',
    report.sla.byState.map((r) => ({ key: r.state, count: r.count })),
  );

  const body = `${lines.join('\n')}\n`;

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="caravan-security-${organisation.slug}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
