import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ProcessQueueForm } from '@/components/admin/security-forms';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import type { RiskLevel } from '@/server/db/schema/enums';
import { canReadSecurity } from '@/modules/olaji/admin';
import {
  alertActivityLabel,
  categoryLabel,
  eventTypeLabel,
  levelLabel,
  processingStatusLabel,
  reviewStatusLabel,
  trustLabel,
} from '@/modules/olaji/labels';
import { alertCounts, listRecentAlertActivity } from '@/modules/olaji/alert-workflow';
import { listRecentEvents, loadOlajiOverview } from '@/modules/olaji/operations';
import { listFindings } from '@/modules/olaji/risk';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security intelligence' };
export const dynamic = 'force-dynamic';

const LEVEL_BADGE: Record<RiskLevel, BadgeVariant> = {
  informational: 'muted',
  low: 'muted',
  medium: 'warning',
  high: 'danger',
  critical: 'danger',
};

const STATUS_BADGE: Record<'pending' | 'processed' | 'failed', BadgeVariant> = {
  pending: 'warning',
  processed: 'positive',
  failed: 'danger',
};

function when(date: Date | null): string {
  if (!date) return 'never';
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

const FINDING_LEVELS: readonly RiskLevel[] = ['critical', 'high', 'medium', 'low', 'informational'];

const FINDING_FILTERS = [
  { key: 'all', label: 'Awaiting review', status: 'open_or_in_review' as const },
  { key: 'open', label: 'Not yet read', status: 'open' as const },
  { key: 'in_review', label: 'In review', status: 'in_review' as const },
  { key: 'confirmed', label: 'Confirmed', status: 'confirmed' as const },
  { key: 'dismissed', label: 'Dismissed', status: 'dismissed' as const },
];

function parseLevel(value: string | undefined): RiskLevel | undefined {
  return FINDING_LEVELS.find((level) => level === value);
}

function parseFindingFilter(value: string | undefined) {
  return FINDING_FILTERS.find((entry) => entry.key === value) ?? FINDING_FILTERS[0]!;
}

export default async function AdminSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ finding?: string; level?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Security intelligence" />;
  }
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security');

  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Security intelligence is limited to platform security staff. If you believe you should
          have access, ask a platform owner.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const { finding: findingParam, level: levelParam } = await searchParams;
  const findingFilter = parseFindingFilter(findingParam);
  const levelFilter = parseLevel(levelParam);

  const db = getDb();
  const [overview, findings, recent, csrfToken, alerts, operational] = await Promise.all([
    loadOlajiOverview(db),
    listFindings(db, {
      reviewStatus: findingFilter.status,
      level: levelFilter,
      limit: 25,
    }),
    listRecentEvents(db, { limit: 10 }),
    getCsrfToken(),
    alertCounts(db),
    listRecentAlertActivity(db, { limit: 8 }),
  ]);

  const openTotal = Object.values(overview.findings.open).reduce((sum, value) => sum + value, 0);
  const activeCases = overview.cases.open + overview.cases.triaged + overview.cases.investigating;

  return (
    <div className="container-page space-y-8 py-10">
      <header className="space-y-3">
        <p className="eyebrow">Platform · OLAJI</p>
        <h1 className="font-display text-3xl text-cream">Security intelligence</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          OLAJI records security-relevant activity from CARAVAN&apos;s own audit trail, groups it
          into evidence, and raises findings that a person reviews. It never changes anyone&apos;s
          access, never submits anything on a user&apos;s behalf, and never decides on its own that
          an account is fraudulent. Everything here is counted from stored rows; where nothing has
          been recorded, it says so.
        </p>
        <p className="text-xs text-muted">
          Last security event ingested: {when(overview.events.lastIngestedAt)} · Page generated{' '}
          {when(overview.generatedAt)}
        </p>
        <nav aria-label="Security sections" className="flex flex-wrap gap-2 text-xs">
          <Link
            href="/admin/security/intelligence"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            Reporting and rule quality
          </Link>
          <Link
            href="/admin/security/rules"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            Detection rules
          </Link>
          <Link
            href="/admin/security/alerts"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            Alerts
          </Link>
          <Link
            href="/admin/security/channels"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            Notification channels
          </Link>
          <Link
            href="/admin/security/on-call"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            On-call
          </Link>
          <Link
            href="/admin/security/investigations"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            Investigations
          </Link>
          <Link
            href="/admin/security/responses"
            className="rounded-sm border border-line px-3 py-1.5 text-gold-300 underline-offset-4 hover:underline"
          >
            Security responses
          </Link>
        </nav>
      </header>

      <MetricGrid>
        <MetricCard
          label="Security events stored"
          value={formatCount(overview.events.total)}
          detail={`${formatCount(overview.events.last24h)} in the last 24 hours`}
        />
        <MetricCard
          label="Awaiting evaluation"
          value={formatCount(overview.health.pending)}
          detail={
            overview.health.oldestPendingAt
              ? `Oldest since ${when(overview.health.oldestPendingAt)}`
              : 'Nothing queued'
          }
          tone={overview.health.pending > 0 ? 'attention' : 'default'}
        />
        <MetricCard
          label="Evaluation failures"
          value={formatCount(overview.health.failed)}
          detail={
            overview.health.failed > 0
              ? 'A failure keeps its event; see below'
              : 'No failures recorded'
          }
          tone={overview.health.failed > 0 ? 'attention' : 'default'}
        />
        <MetricCard
          label="Findings awaiting review"
          value={formatCount(openTotal)}
          detail={
            openTotal > 0
              ? `${overview.findings.open.high + overview.findings.open.critical} at high or critical`
              : 'No finding has been raised'
          }
        />
        <MetricCard
          label="Open investigation cases"
          value={formatCount(activeCases)}
          detail={`${formatCount(overview.cases.resolved + overview.cases.closed)} resolved or closed`}
        />
        <MetricCard
          label="Events due for purge"
          value={formatCount(overview.retention.dueForPurge)}
          detail={`Retention runs up to ${overview.retention.horizonDays} days, by category`}
          tone={overview.retention.dueForPurge > 0 ? 'attention' : 'default'}
        />
      </MetricGrid>

      <FormSection
        title="Security operations"
        description="Alerts are raised from findings by a versioned routing policy and delivered in-app to staff who hold the security read permission. Nothing here counts a message as sent when it was not."
      >
        <MetricGrid>
          <MetricCard
            label="Active alerts"
            value={formatCount(alerts.open)}
            detail="Not resolved or suppressed"
          />
          <MetricCard
            label="Unacknowledged"
            value={formatCount(alerts.unacknowledged)}
            detail="No reviewer has recorded seeing these"
            tone={alerts.unacknowledged > 0 ? 'attention' : 'default'}
          />
          <MetricCard
            label="Escalated"
            value={formatCount(alerts.escalated)}
            detail="Past their window or escalated by a reviewer"
            tone={alerts.escalated > 0 ? 'attention' : 'default'}
          />
          <MetricCard
            label="Due to escalate"
            value={formatCount(alerts.dueForEscalation)}
            detail="Maintenance escalates these on its next run"
            tone={alerts.dueForEscalation > 0 ? 'attention' : 'default'}
          />
          <MetricCard
            label="Delivery failures"
            value={formatCount(alerts.deliveryFailed)}
            detail="In-app delivery reached nobody"
            tone={alerts.deliveryFailed > 0 ? 'attention' : 'default'}
          />
          <MetricCard
            label="Cases awaiting review"
            value={formatCount(overview.cases.open + overview.cases.triaged)}
            detail="Open or triaged, not yet being investigated"
          />
        </MetricGrid>

        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/admin/security/alerts"
            className="rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1.5 text-xs text-gold-200"
          >
            Open the alert queue
          </Link>
          <Link
            href="/admin/security/alerts?state=escalated"
            className="rounded-sm border border-line px-3 py-1.5 text-xs text-muted-strong hover:border-gold-500/60"
          >
            Escalated alerts
          </Link>
          <Link
            href="/admin/security/alerts?state=delivery_failed"
            className="rounded-sm border border-line px-3 py-1.5 text-xs text-muted-strong hover:border-gold-500/60"
          >
            Delivery failures
          </Link>
          <Link
            href="/admin/security/cases"
            className="rounded-sm border border-line px-3 py-1.5 text-xs text-muted-strong hover:border-gold-500/60"
          >
            Investigation cases
          </Link>
        </div>

        <h3 className="mt-6 text-sm font-medium text-cream">Recent operational activity</h3>
        {operational.length === 0 ? (
          <p className="mt-2 text-sm text-muted">
            No alert activity recorded. This is the expected state until a finding crosses a routing
            threshold.
          </p>
        ) : (
          <ol className="mt-3 space-y-2">
            {operational.map((entry) => (
              <li key={entry.id} className="border-l border-line pl-3">
                <p className="text-xs text-muted">
                  {when(entry.createdAt)} · {entry.actorEmail ?? 'System'} ·{' '}
                  {alertActivityLabel(entry.kind)} ·{' '}
                  <Link
                    href={`/admin/security/alerts/${entry.alertId}`}
                    className="font-mono text-gold-300 underline-offset-4 hover:underline"
                  >
                    {entry.reference}
                  </Link>
                </p>
                {entry.note ? <p className="mt-1 text-sm text-muted-strong">{entry.note}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </FormSection>

      <FormSection
        title="Intake and evaluation"
        description="OLAJI reads the audit trail rather than asking every module to report twice, so one action cannot be recorded two different ways."
      >
        <ProcessQueueForm csrfToken={csrfToken} />
      </FormSection>

      <FormSection
        title="Findings"
        description="A finding describes observations. It is not a verdict about a person, and reviewing it does not restrict anyone."
      >
        <nav aria-label="Filter findings by review state" className="mb-4 flex flex-wrap gap-2">
          {FINDING_FILTERS.map((entry) => {
            const params = new URLSearchParams({ finding: entry.key });
            if (levelFilter) params.set('level', levelFilter);
            const active = entry.key === findingFilter.key;
            return (
              <Link
                key={entry.key}
                href={`/admin/security?${params.toString()}`}
                aria-current={active ? 'page' : undefined}
                className={
                  active
                    ? 'rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1 text-xs text-gold-200'
                    : 'rounded-sm border border-line px-3 py-1 text-xs text-muted-strong hover:border-gold-500/60'
                }
              >
                {entry.label}
              </Link>
            );
          })}
        </nav>

        <nav aria-label="Filter findings by risk level" className="mb-6 flex flex-wrap gap-2">
          <Link
            href={`/admin/security?finding=${findingFilter.key}`}
            aria-current={levelFilter ? undefined : 'page'}
            className={
              levelFilter
                ? 'rounded-sm border border-line px-3 py-1 text-xs text-muted-strong hover:border-gold-500/60'
                : 'rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1 text-xs text-gold-200'
            }
          >
            Any level
          </Link>
          {FINDING_LEVELS.map((level) => {
            const params = new URLSearchParams({ finding: findingFilter.key, level });
            const active = level === levelFilter;
            return (
              <Link
                key={level}
                href={`/admin/security?${params.toString()}`}
                aria-current={active ? 'page' : undefined}
                className={
                  active
                    ? 'rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1 text-xs text-gold-200'
                    : 'rounded-sm border border-line px-3 py-1 text-xs text-muted-strong hover:border-gold-500/60'
                }
              >
                {levelLabel(level)}
              </Link>
            );
          })}
        </nav>

        {findings.length === 0 ? (
          <EmptyState
            title="Nothing matches this filter"
            description="OLAJI raises a finding only when a deterministic policy threshold is crossed by recorded events. No finding matches the review state and level selected, which is the expected state on a quiet platform."
          />
        ) : (
          <ul className="space-y-3">
            {findings.map((finding) => (
              <li key={finding.id} className="rounded-sm border border-line bg-ink-900/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={LEVEL_BADGE[finding.level]}>{levelLabel(finding.level)}</Badge>
                  <Badge>{reviewStatusLabel(finding.reviewStatus)}</Badge>
                  <span className="text-sm font-medium text-cream">
                    {eventTypeLabel(finding.signalType.replace(/_/g, '.'))}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted-strong">
                  {finding.explanation}
                </p>
                <p className="mt-2 text-xs text-muted">
                  Severity {finding.severity}/5 · Confidence {finding.confidence}% ·{' '}
                  {formatCount(finding.evidenceCount)} evidence record(s) · Policy{' '}
                  {finding.policyKey} v{finding.policyVersion}
                  {finding.caseId ? ' · On a case' : ''}
                </p>
                <Link
                  href={`/admin/security/findings/${finding.id}`}
                  className="mt-3 inline-block text-sm text-gold-300 underline-offset-4 hover:underline"
                >
                  Open finding
                </Link>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Event activity, last 7 days"
        description="Counted by category. An empty table means no security-relevant activity was recorded, not that the page failed to load."
      >
        {overview.events.byCategory.length === 0 ? (
          <EmptyState
            title="No events in the last 7 days"
            description="Nothing security-relevant has been recorded this week. Run the queue above after real activity, or check that audit records exist."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[22rem] text-sm">
              <caption className="sr-only">Security events per category in the last 7 days</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Category
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Events
                  </th>
                </tr>
              </thead>
              <tbody>
                {overview.events.byCategory.map((row) => (
                  <tr key={row.category} className="border-b border-line/60">
                    <td className="py-2 text-muted-strong">{categoryLabel(row.category)}</td>
                    <td className="py-2 text-right text-cream">{formatCount(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {overview.events.byTrust.length > 0 ? (
          <p className="mt-4 text-xs text-muted">
            Trust classification:{' '}
            {overview.events.byTrust
              .map((row) => `${trustLabel(row.trust).toLowerCase()} ${formatCount(row.total)}`)
              .join(' · ')}
          </p>
        ) : null}
      </FormSection>

      <FormSection
        title="Processing failures"
        description="An event that failed evaluation keeps its record and its error, so it can be retried rather than lost."
      >
        {overview.failures.length === 0 ? (
          <p className="text-sm text-muted">No evaluation failures recorded.</p>
        ) : (
          <ul className="space-y-2">
            {overview.failures.map((failure) => (
              <li
                key={failure.eventId}
                className="rounded-sm border border-red-900/40 bg-red-500/5 px-4 py-3"
              >
                <p className="text-sm text-cream">{eventTypeLabel(failure.type)}</p>
                <p className="mt-1 text-xs text-muted">
                  {failure.attempts} attempt(s) · last updated {when(failure.updatedAt)}
                </p>
                {failure.lastError ? (
                  <p className="mt-1 text-xs break-words text-red-300">{failure.lastError}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Recent events"
        description="The newest recorded events and whether OLAJI has finished evaluating each one."
      >
        {recent.length === 0 ? (
          <EmptyState
            title="No security events yet"
            description="OLAJI records events when a module reports one or when the queue above translates an audit record. Nothing has been recorded so far."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <caption className="sr-only">Ten most recent security events</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Occurred
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Event
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Source
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    State
                  </th>
                </tr>
              </thead>
              <tbody>
                {recent.map((event) => (
                  <tr key={event.id} className="border-b border-line/60 align-top">
                    <td className="py-2 text-xs whitespace-nowrap text-muted">
                      {when(event.occurredAt)}
                    </td>
                    <td className="py-2 text-muted-strong">
                      {eventTypeLabel(event.type)}
                      <span className="block text-xs text-muted">
                        {categoryLabel(event.category)}
                      </span>
                    </td>
                    <td className="py-2 text-xs text-muted">{event.sourceModule}</td>
                    <td className="py-2 text-right">
                      <Badge variant={STATUS_BADGE[event.status]}>
                        {processingStatusLabel(event.status)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      <FormSection
        title="Retention"
        description="Each event is given a deletion date when it is recorded, from its category's retention rule. Purges run through scheduled maintenance in bounded batches."
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Due for purge now</dt>
            <dd className="mt-1 text-cream">{formatCount(overview.retention.dueForPurge)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Earliest deletion date</dt>
            <dd className="mt-1 text-cream">{when(overview.retention.oldestRetainUntil)}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Financial and administrative evidence is kept for two years; identity and account evidence
          for one year; abuse signals for 180 days. Deleting an event also deletes its evidence
          links; a finding keeps its explanation and loses only the pointer.
        </p>
        <Link
          href="/admin/security/cases"
          className="mt-4 inline-block text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Investigation cases
        </Link>
      </FormSection>
    </div>
  );
}
