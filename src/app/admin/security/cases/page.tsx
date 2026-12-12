import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import type { RiskLevel, SecurityCaseStatus } from '@/server/db/schema/enums';
import { canReadSecurity } from '@/modules/olaji/admin';
import { caseStatusCounts } from '@/modules/olaji/cases';
import { listCaseQueue, unassignedCaseCount } from '@/modules/olaji/case-workflow';
import { caseStatusLabel, levelLabel } from '@/modules/olaji/labels';
import type { SecurityCaseStatus as CaseStatus } from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Investigation cases' };
export const dynamic = 'force-dynamic';

const SEVERITY_BADGE: Record<RiskLevel, BadgeVariant> = {
  informational: 'muted',
  low: 'muted',
  medium: 'warning',
  high: 'danger',
  critical: 'danger',
};

const STATUS_ORDER: SecurityCaseStatus[] = [
  'open',
  'triaged',
  'investigating',
  'resolved',
  'closed',
];

function parseStatus(value: string | undefined): CaseStatus | undefined {
  const statuses: readonly CaseStatus[] = [
    'open',
    'triaged',
    'investigating',
    'resolved',
    'closed',
  ];
  return statuses.find((status) => status === value);
}

export default async function SecurityCasesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Investigation cases" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/cases');

  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Security intelligence is limited to platform security staff.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const { status: statusParam } = await searchParams;
  const status = parseStatus(statusParam);

  const db = getDb();
  const [cases, counts, unassigned] = await Promise.all([
    listCaseQueue(db, { status, limit: 50 }),
    caseStatusCounts(db),
    unassignedCaseCount(db),
  ]);

  return (
    <div className="container-page space-y-8 py-10">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/admin/security" className="text-gold-300 underline-offset-4 hover:underline">
          Security intelligence
        </Link>
        <span aria-hidden="true"> / </span>
        <span>Cases</span>
      </nav>

      <header className="space-y-3">
        <p className="eyebrow">Platform · OLAJI</p>
        <h1 className="font-display text-3xl text-cream">Investigation cases</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          A case groups findings that belong to one enquiry and carries the work on them:
          assignment, triage, severity, notes, findings, resolution and closure. Every move is on
          the case timeline and in the audit trail. None of it restricts the subject or notifies
          them.
        </p>
        <p className="text-xs text-muted">{formatCount(unassigned)} case(s) awaiting assignment.</p>
      </header>

      <MetricGrid>
        {STATUS_ORDER.map((status) => (
          <MetricCard
            key={status}
            label={caseStatusLabel(status)}
            value={formatCount(counts[status])}
            tone={status === 'open' && counts.open > 0 ? 'attention' : 'default'}
          />
        ))}
      </MetricGrid>

      <nav aria-label="Filter cases by status" className="flex flex-wrap gap-2">
        <Link
          href="/admin/security/cases"
          aria-current={status ? undefined : 'page'}
          className={
            status
              ? 'rounded-sm border border-line px-3 py-1 text-xs text-muted-strong hover:border-gold-500/60'
              : 'rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1 text-xs text-gold-200'
          }
        >
          All
        </Link>
        {STATUS_ORDER.map((entry) => (
          <Link
            key={entry}
            href={`/admin/security/cases?status=${entry}`}
            aria-current={status === entry ? 'page' : undefined}
            className={
              status === entry
                ? 'rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1 text-xs text-gold-200'
                : 'rounded-sm border border-line px-3 py-1 text-xs text-muted-strong hover:border-gold-500/60'
            }
          >
            {caseStatusLabel(entry)}
          </Link>
        ))}
      </nav>

      <FormSection
        title="Cases"
        description="Newest first. A case with no findings is a placeholder for an enquiry someone has started."
      >
        {cases.length === 0 ? (
          <EmptyState
            title={
              status
                ? `No ${caseStatusLabel(status).toLowerCase()} cases`
                : 'No investigation cases'
            }
            description={
              status
                ? 'No case is in that state. Clear the filter to see every case.'
                : 'Cases are opened deliberately from a finding when an enquiry is warranted. None has been opened, which is the expected state when no finding needs one.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <caption className="sr-only">Investigation cases, newest first</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Reference
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Title
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Severity
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Assignee
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Status
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Findings
                  </th>
                </tr>
              </thead>
              <tbody>
                {cases.map((entry) => (
                  <tr key={entry.id} className="border-b border-line/60 align-top">
                    <td className="py-2 font-mono text-xs whitespace-nowrap text-muted-strong">
                      <Link
                        href={`/admin/security/cases/${entry.id}`}
                        className="text-gold-300 underline-offset-4 hover:underline"
                      >
                        {entry.reference}
                      </Link>
                    </td>
                    <td className="py-2 text-cream">
                      <Link
                        href={`/admin/security/cases/${entry.id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {entry.title}
                      </Link>
                      <span className="block text-xs text-muted">
                        Opened {entry.openedAt.toISOString().slice(0, 10)}
                      </span>
                    </td>
                    <td className="py-2">
                      <Badge variant={SEVERITY_BADGE[entry.severity]}>
                        {levelLabel(entry.severity)}
                      </Badge>
                    </td>
                    <td className="py-2 text-muted-strong">{caseStatusLabel(entry.status)}</td>
                    <td className="py-2 text-xs text-muted">
                      {entry.assignedToEmail ?? 'Unassigned'}
                    </td>
                    <td className="py-2 text-right text-cream">
                      {formatCount(entry.findingCount)}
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
