import { NextResponse } from 'next/server';
import { recordAuditEvent } from '@/modules/audit/audit';
import { parseAnalyticsRange } from '@/modules/analytics/range';
import { loadViewer } from '@/modules/identity/current-user';
import { canReadSecurity } from '@/modules/olaji/admin';
import { loadSecurityIntelligence } from '@/modules/olaji/intelligence';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

/** Escapes one CSV cell. Free text is quoted and doubled, never interpreted. */
function cell(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * CSV download of the security intelligence summary.
 *
 * Authorisation is checked here, before any row is read, and the download is
 * written to the audit trail: reading the whole security picture is itself a
 * security-relevant act. The file contains aggregates only — no subject
 * identifiers, no explanations naming an account.
 */
export async function GET(request: Request): Promise<Response> {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return NextResponse.json({ error: 'Storage is not configured.' }, { status: 503 });
  }
  if (viewer.status === 'anonymous') {
    return NextResponse.json({ error: 'Sign in to download this report.' }, { status: 401 });
  }
  if (!canReadSecurity(viewer.context.actor)) {
    return NextResponse.json({ error: 'Security reporting is restricted.' }, { status: 403 });
  }

  const url = new URL(request.url);
  const { range, error } = parseAnalyticsRange({
    preset: url.searchParams.get('preset'),
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    timezone: url.searchParams.get('timezone'),
  });
  if (error) return NextResponse.json({ error }, { status: 400 });

  const db = getDb();
  const report = await loadSecurityIntelligence(db, {
    preset: range.preset,
    from: range.start?.toISOString(),
    to: range.endExclusive.toISOString(),
    timezone: range.timezone,
  });

  type Row = [string, string, string, string | number, string | number, string];
  const rows: Row[] = [
    ['summary', 'findings_total', 'Findings raised', report.findings.total, '', ''],
    [
      'summary',
      'findings_awaiting_review',
      'Awaiting review',
      report.findings.awaitingReview,
      '',
      '',
    ],
    ['summary', 'findings_reviewed', 'Reviewed', report.findings.reviewed, '', ''],
    ['summary', 'alerts_raised', 'Alerts raised', report.alerts.raised, '', ''],
    ['summary', 'alerts_escalated', 'Alerts escalated', report.alerts.escalated, '', ''],
    ['summary', 'cases_opened', 'Cases opened', report.cases.opened, '', ''],
    ['summary', 'cases_closed', 'Cases closed', report.cases.closed, '', ''],
  ];

  for (const row of report.findings.byLevel) {
    rows.push(['findings_by_level', row.level, row.level, row.count, '', '']);
  }
  for (const row of report.findings.outcomes) {
    rows.push(['review_outcome', row.outcome, row.outcome, row.count, '', '']);
  }
  for (const row of report.detection) {
    rows.push(['detection_day', row.date, row.date, row.findings, '', '']);
  }
  for (const rule of report.rules) {
    rows.push([
      'rule_quality',
      rule.signalType,
      rule.name,
      rule.findings,
      rule.reviewed,
      rule.suppressed
        ? 'outcomes suppressed'
        : rule.benignShare === null
          ? ''
          : `${rule.benignShare}% benign or duplicate`,
    ]);
  }

  const lines = [
    ['section', 'key', 'label', 'value', 'reviewed', 'note'].join(','),
    ...rows.map((row) => row.map(cell).join(',')),
  ];

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: viewer.context.actor.userId,
    action: 'security.intelligence.exported',
    entityType: 'security_report',
    metadata: {
      preset: range.preset,
      from: range.start?.toISOString() ?? null,
      to: range.endExclusive.toISOString(),
      rows: rows.length,
    },
  });

  const stamp = report.generatedAt.toISOString().slice(0, 10);
  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="caravan-security-intelligence-${stamp}.csv"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
