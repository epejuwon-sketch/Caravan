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
import { caseStatusCounts, listCases } from '@/modules/olaji/cases';
import { caseStatusLabel, levelLabel } from '@/modules/olaji/labels';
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

export default async function SecurityCasesPage() {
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

  const db = getDb();
  const [cases, counts] = await Promise.all([listCases(db, { limit: 25 }), caseStatusCounts(db)]);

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
          A case groups findings that belong to one enquiry. Opening a case records that a person is
          looking; it does not restrict the subject, notify them, or decide anything. The wider
          incident workflow is not built yet, so cases open and stay open until that milestone
          arrives.
        </p>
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

      <FormSection
        title="Cases"
        description="Newest first. A case with no findings is a placeholder for an enquiry someone has started."
      >
        {cases.length === 0 ? (
          <EmptyState
            title="No investigation cases"
            description="Cases are opened deliberately from a finding when an enquiry is warranted. None has been opened, which is the expected state when no finding needs one."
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
                      {entry.reference}
                    </td>
                    <td className="py-2 text-cream">
                      {entry.title}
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
