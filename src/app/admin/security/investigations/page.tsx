import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import {
  ConfirmRelationshipForm,
  WithdrawRelationshipForm,
} from '@/components/admin/investigation-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import {
  investigationOverview,
  listInvestigations,
  upcomingDeadlines,
  workloadSummary,
} from '@/modules/olaji/investigations';
import {
  RELATIONSHIP_TYPE_LABELS,
  listSuggestedRelationships,
  relationshipSummary,
} from '@/modules/olaji/relationships';
import { escalationCounts, listEscalations } from '@/modules/olaji/sla/escalation';
import {
  SLA_POLICY,
  SLA_PRIORITY_LABELS,
  SLA_TARGET_LABELS,
  formatDuration,
} from '@/modules/olaji/sla/policy';
import { caseStatusLabel, levelLabel } from '@/modules/olaji/labels';
import type { SecuritySlaPriority, SecuritySlaTarget } from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Investigation intelligence' };
export const dynamic = 'force-dynamic';

const PRIORITY_BADGE: Record<SecuritySlaPriority, BadgeVariant> = {
  urgent: 'danger',
  high: 'warning',
  normal: 'muted',
  low: 'muted',
};

function when(date: Date | null): string {
  if (!date) return '—';
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

function relative(remainingMs: number): string {
  return remainingMs < 0
    ? `${formatDuration(-remainingMs)} overdue`
    : `in ${formatDuration(remainingMs)}`;
}

export default async function InvestigationsPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Investigation intelligence" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/investigations');

  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Investigation intelligence is limited to platform security staff.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const actor = viewer.context.actor;
  const db = getDb();
  const canWrite = canWriteSecurity(actor);

  const [
    overview,
    summary,
    suggestions,
    escalations,
    escalationSummary,
    deadlines,
    workload,
    investigations,
    csrfToken,
  ] = await Promise.all([
    investigationOverview(db, { actor }),
    relationshipSummary(db, { actor }),
    listSuggestedRelationships(db, { actor, limit: 10 }),
    listEscalations(db, { openOnly: true, limit: 10 }),
    escalationCounts(db),
    upcomingDeadlines(db, { actor, limit: 10 }),
    workloadSummary(db, { actor }),
    listInvestigations(db, { actor, filter: { limit: 100 } }),
    getCsrfToken(),
  ]);

  const overdue = deadlines.filter((row) => row.remainingMs < 0);
  const upcoming = deadlines.filter((row) => row.remainingMs >= 0);
  const openInvestigations = investigations.filter((row) =>
    ['open', 'triaged', 'investigating'].includes(row.status),
  );

  return (
    <div className="container-page space-y-8 py-10">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/admin/security" className="text-gold-300 underline-offset-4 hover:underline">
          Security intelligence
        </Link>
        <span aria-hidden="true"> / </span>
        <span>Investigations</span>
      </nav>

      <header className="space-y-3">
        <p className="eyebrow">Cross-case intelligence</p>
        <h1 className="font-display text-3xl text-cream">Investigations</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-strong">
          Relationships between cases, deadlines against the investigation SLA, and the queue behind
          them. Every number here is a count of stored records; nothing is estimated.
        </p>
      </header>

      <MetricGrid>
        <MetricCard label="Open cases" value={formatCount(overview.openCases)} />
        <MetricCard label="Overdue" value={formatCount(workload.overdue)} />
        <MetricCard label="Due within 24h" value={formatCount(workload.approaching)} />
        <MetricCard label="Open escalations" value={formatCount(overview.escalationsOpen)} />
        <MetricCard label="Suggested links" value={formatCount(summary.suggested)} />
        <MetricCard label="Confirmed links" value={formatCount(summary.confirmed)} />
      </MetricGrid>

      <FormSection
        title="Suggested relationships awaiting review"
        description="Correlation proposes a link only when two cases share a verified account, organisation or integration reference. A suggestion changes nothing until a person confirms it."
      >
        {suggestions.length === 0 ? (
          <EmptyState
            title="No suggestions waiting"
            description="Either correlation has not run yet, or it found nothing it could justify. The maintenance pass adds suggestions for open cases; you can also run it from a case page."
          />
        ) : (
          <ul className="space-y-4">
            {suggestions.map((suggestion) => (
              <li
                key={suggestion.id}
                className="rounded-sm border border-line bg-ink-900/40 p-4"
                data-testid="suggested-relationship"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="warning">Suggested</Badge>
                  <Badge variant="muted">{RELATIONSHIP_TYPE_LABELS[suggestion.type]}</Badge>
                  <Link
                    href={`/admin/security/cases/${suggestion.sourceCaseId}`}
                    className="text-sm text-gold-300 underline-offset-4 hover:underline"
                  >
                    {suggestion.sourceReference}
                  </Link>
                  <span className="text-xs text-muted">and</span>
                  <Link
                    href={`/admin/security/cases/${suggestion.relatedCaseId}`}
                    className="text-sm text-gold-300 underline-offset-4 hover:underline"
                  >
                    {suggestion.relatedReference}
                  </Link>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted-strong">
                  {suggestion.rationale}
                </p>
                <p className="mt-2 text-xs text-muted">Suggested {when(suggestion.createdAt)}</p>
                {canWrite ? (
                  <div className="mt-3 grid gap-3 border-t border-line/60 pt-3 sm:grid-cols-2">
                    <ConfirmRelationshipForm
                      csrfToken={csrfToken}
                      relationshipId={suggestion.id}
                      caseId={suggestion.sourceCaseId}
                    />
                    <WithdrawRelationshipForm
                      csrfToken={csrfToken}
                      relationshipId={suggestion.id}
                      caseId={suggestion.sourceCaseId}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection
          title="Overdue investigations"
          description="A deadline has passed and the step it names has not been recorded."
        >
          {overdue.length === 0 ? (
            <p className="text-sm text-muted">Nothing is overdue.</p>
          ) : (
            <ul className="space-y-3">
              {overdue.map((row) => (
                <li key={`${row.caseId}-${row.target}`} className="border-danger/60 border-l pl-3">
                  <Link
                    href={`/admin/security/cases/${row.caseId}`}
                    className="text-sm text-cream underline-offset-4 hover:underline"
                  >
                    {row.reference}
                  </Link>
                  <p className="text-xs text-muted">
                    {SLA_TARGET_LABELS[row.target as SecuritySlaTarget]} ·{' '}
                    {relative(row.remainingMs)} · {SLA_PRIORITY_LABELS[row.priority]}
                    {row.assignedToEmail ? ` · ${row.assignedToEmail}` : ' · unassigned'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </FormSection>

        <FormSection
          title="Upcoming deadlines"
          description="The next step due on each open case, soonest first."
        >
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted">No open deadlines.</p>
          ) : (
            <ul className="space-y-3">
              {upcoming.map((row) => (
                <li key={`${row.caseId}-${row.target}`} className="border-l border-line pl-3">
                  <Link
                    href={`/admin/security/cases/${row.caseId}`}
                    className="text-sm text-cream underline-offset-4 hover:underline"
                  >
                    {row.reference}
                  </Link>
                  <p className="text-xs text-muted">
                    {SLA_TARGET_LABELS[row.target as SecuritySlaTarget]} ·{' '}
                    {relative(row.remainingMs)} · {when(row.dueAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>

      <FormSection
        title="SLA status by case"
        description={`Targets come from policy ${SLA_POLICY.key} v${SLA_POLICY.version}. A target is met only when its timestamp exists and falls inside the deadline.`}
      >
        {openInvestigations.length === 0 ? (
          <EmptyState
            title="No open investigations"
            description="Open a case to start a clock. Each case gets six deadlines computed from its severity at open time."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th scope="col" className="py-2 pr-4">
                    Case
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    Priority
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    Status
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    SLA
                  </th>
                  <th scope="col" className="py-2">
                    Owner
                  </th>
                </tr>
              </thead>
              <tbody>
                {openInvestigations.map((row) => (
                  <tr key={row.caseId} className="border-t border-line/60">
                    <td className="py-2 pr-4">
                      <Link
                        href={`/admin/security/cases/${row.caseId}`}
                        className="text-gold-300 underline-offset-4 hover:underline"
                      >
                        {row.reference}
                      </Link>
                      <span className="block text-xs text-muted">{row.title}</span>
                    </td>
                    <td className="py-2 pr-4">
                      <Badge variant={PRIORITY_BADGE[row.priority]}>
                        {SLA_PRIORITY_LABELS[row.priority]}
                      </Badge>
                    </td>
                    <td className="py-2 pr-4 text-xs text-muted-strong">
                      {caseStatusLabel(row.status)}
                      <span className="block text-muted">{levelLabel(row.severity)}</span>
                    </td>
                    <td className="py-2 pr-4 text-xs text-muted-strong">
                      {row.slaState === 'none' ? 'No clock' : row.slaState}
                      {row.nextDueRemainingMs !== null && row.nextDueTarget ? (
                        <span className="block text-muted">
                          {SLA_TARGET_LABELS[row.nextDueTarget as SecuritySlaTarget]}{' '}
                          {relative(row.nextDueRemainingMs)}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 text-xs text-muted-strong">
                      {row.assignedToEmail ?? 'Unassigned'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection
          title="Workload"
          description="Queue facts, not a league table. Counts describe work waiting, not how anyone is performing."
        >
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Open cases</dt>
              <dd className="text-cream">{formatCount(workload.openCases)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Unassigned</dt>
              <dd className="text-cream">{formatCount(workload.unassigned)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Overdue</dt>
              <dd className="text-cream">{formatCount(workload.overdue)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Due within 24h</dt>
              <dd className="text-cream">{formatCount(workload.approaching)}</dd>
            </div>
          </dl>

          <h3 className="mt-5 text-xs tracking-wide text-muted uppercase">By priority</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {(['urgent', 'high', 'normal', 'low'] as const).map((priority) => (
              <li key={priority} className="flex justify-between">
                <span className="text-muted-strong">{SLA_PRIORITY_LABELS[priority]}</span>
                <span className="text-cream">{formatCount(workload.byPriority[priority])}</span>
              </li>
            ))}
          </ul>

          <h3 className="mt-5 text-xs tracking-wide text-muted uppercase">Ageing</h3>
          <ul className="mt-2 space-y-1 text-sm">
            <li className="flex justify-between">
              <span className="text-muted-strong">Under a day</span>
              <span className="text-cream">{formatCount(workload.ageing.underOneDay)}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted-strong">1–7 days</span>
              <span className="text-cream">{formatCount(workload.ageing.oneToSevenDays)}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted-strong">7–30 days</span>
              <span className="text-cream">{formatCount(workload.ageing.sevenToThirtyDays)}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted-strong">Over 30 days</span>
              <span className="text-cream">{formatCount(workload.ageing.overThirtyDays)}</span>
            </li>
          </ul>

          <h3 className="mt-5 text-xs tracking-wide text-muted uppercase">Per assignee</h3>
          {workload.byAssignee.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Every open case is unassigned.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {workload.byAssignee.map((row) => (
                <li key={row.assignee} className="flex justify-between gap-3">
                  <span className="truncate text-muted-strong">{row.assignee}</span>
                  <span className="shrink-0 text-cream">
                    {formatCount(row.assigned)} open
                    {row.overdue > 0 ? ` · ${formatCount(row.overdue)} overdue` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>

        <FormSection
          title="Escalations"
          description="Raised by the deadline watcher. Delivery is in-app to the on-call roster and the case owner; no outbound channel is used for these."
        >
          <p className="text-xs text-muted">
            {formatCount(escalationSummary.open)} open ·{' '}
            {formatCount(escalationSummary.acknowledged)} acknowledged ·{' '}
            {formatCount(escalationSummary.resolved)} resolved ·{' '}
            {formatCount(escalationSummary.breaches)} from breaches
          </p>

          {escalations.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              No open escalations. The watcher raises one when a deadline is close or has passed,
              and never twice for the same window.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {escalations.map((escalation) => (
                <li key={escalation.id} className="rounded-sm border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={escalation.kind === 'breach' ? 'danger' : 'warning'}>
                      {escalation.kind === 'breach' ? 'Breach' : 'Due soon'}
                    </Badge>
                    <Link
                      href={`/admin/security/cases/${escalation.caseId}`}
                      className="text-sm text-gold-300 underline-offset-4 hover:underline"
                    >
                      {escalation.caseReference}
                    </Link>
                    <span className="text-xs text-muted">
                      {SLA_TARGET_LABELS[escalation.target]}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted">{escalation.deliveryNote}</p>
                  <p className="mt-1 text-xs text-muted">
                    Raised {when(escalation.raisedAt)} · {escalation.state}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>

      <FormSection
        title="Confirmed relationships"
        description="Links a person has decided on. The history keeps withdrawn links too, with the reason."
      >
        <p className="text-sm text-muted-strong">
          {formatCount(summary.confirmed)} confirmed · {formatCount(summary.withdrawn)} withdrawn
        </p>
        {Object.keys(summary.byType).length === 0 ? (
          <p className="mt-2 text-sm text-muted">
            No relationships recorded yet. Open a case and relate it to another one; correlation
            will also suggest links it can justify.
          </p>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {Object.entries(summary.byType).map(([type, total]) => (
              <li key={type} className="flex justify-between text-sm">
                <span className="text-muted-strong">
                  {RELATIONSHIP_TYPE_LABELS[type as keyof typeof RELATIONSHIP_TYPE_LABELS] ?? type}
                </span>
                <span className="text-cream">{formatCount(total)}</span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <p className="text-xs leading-relaxed text-muted">
        Business-time deadlines count only Monday to Friday, 08:00–18:00 in {SLA_POLICY.timezone}.
        Stored timestamps are UTC; the times above are UTC.
      </p>
    </div>
  );
}
