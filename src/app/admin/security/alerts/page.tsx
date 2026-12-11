import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { loadViewer } from '@/modules/identity/current-user';
import type {
  SecurityAlertPriority,
  SecurityAlertState,
  SecurityEventCategory,
} from '@/server/db/schema/enums';
import { canReadSecurity } from '@/modules/olaji/admin';
import { alertCounts, listAlerts } from '@/modules/olaji/alert-workflow';
import { listSecurityStaff } from '@/modules/olaji/case-workflow';
import {
  alertPriorityLabel,
  alertStateLabel,
  categoryLabel,
  eventTypeLabel,
  levelLabel,
} from '@/modules/olaji/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security alerts' };
export const dynamic = 'force-dynamic';

const PRIORITY_BADGE: Record<SecurityAlertPriority, BadgeVariant> = {
  low: 'muted',
  normal: 'muted',
  high: 'warning',
  urgent: 'danger',
};

const STATE_BADGE: Record<SecurityAlertState, BadgeVariant> = {
  pending: 'warning',
  ready: 'warning',
  delivered: 'muted',
  acknowledged: 'gold',
  escalated: 'danger',
  resolved: 'positive',
  delivery_failed: 'danger',
  suppressed: 'muted',
};

const PRIORITIES: readonly SecurityAlertPriority[] = ['urgent', 'high', 'normal', 'low'];

const STATES: readonly SecurityAlertState[] = [
  'ready',
  'delivered',
  'acknowledged',
  'escalated',
  'delivery_failed',
  'resolved',
  'suppressed',
];

const CATEGORIES: readonly SecurityEventCategory[] = [
  'identity',
  'session',
  'account',
  'application',
  'opportunity',
  'document',
  'payment',
  'integration',
  'administration',
  'ingestion',
  'abuse',
];

const RANGES = [
  { key: '24h', label: 'Last 24 hours', hours: 24 },
  { key: '7d', label: 'Last 7 days', hours: 24 * 7 },
  { key: '30d', label: 'Last 30 days', hours: 24 * 30 },
  { key: 'all', label: 'Any time', hours: 0 },
] as const;

function parsePriority(value: string | undefined): SecurityAlertPriority | undefined {
  return PRIORITIES.find((priority) => priority === value);
}

function parseState(value: string | undefined): SecurityAlertState | undefined {
  return STATES.find((state) => state === value);
}

function parseCategory(value: string | undefined): SecurityEventCategory | undefined {
  return CATEGORIES.find((category) => category === value);
}

function filterHref(
  current: Record<string, string | undefined>,
  patch: Record<string, string | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...current, ...patch })) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `/admin/security/alerts?${query}` : '/admin/security/alerts';
}

function chipClass(active: boolean): string {
  return active
    ? 'rounded-sm border border-gold-500/60 bg-gold-500/10 px-3 py-1 text-xs text-gold-200'
    : 'rounded-sm border border-line px-3 py-1 text-xs text-muted-strong hover:border-gold-500/60';
}

export default async function SecurityAlertsPage({
  searchParams,
}: {
  searchParams: Promise<{
    state?: string;
    priority?: string;
    category?: string;
    assignee?: string;
    range?: string;
  }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security alerts" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/alerts');

  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Security operations are limited to platform security staff. If you believe you should have
          access, ask a platform owner.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const params = await searchParams;
  const state = parseState(params.state);
  const priority = parsePriority(params.priority);
  const category = parseCategory(params.category);
  const assignee = params.assignee ?? undefined;
  const range = RANGES.find((entry) => entry.key === params.range) ?? RANGES[1];

  const now = new Date();
  const since = range.hours > 0 ? new Date(now.getTime() - range.hours * 3_600_000) : undefined;
  const current = {
    state: params.state,
    priority: params.priority,
    category: params.category,
    assignee: params.assignee,
    range: params.range,
  };

  const db = getDb();
  const [alerts, counts, staff] = await Promise.all([
    listAlerts(db, {
      state,
      priority,
      category,
      assignedToUserId: assignee,
      since,
      limit: 100,
    }),
    alertCounts(db, { now }),
    listSecurityStaff(db),
  ]);

  const filtered = Boolean(state || priority || category || assignee || params.range);

  return (
    <div className="container-page space-y-8 py-10">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/admin/security" className="text-gold-300 underline-offset-4 hover:underline">
          Security intelligence
        </Link>
        <span aria-hidden="true"> / </span>
        <span>Alerts</span>
      </nav>

      <header className="space-y-3">
        <p className="eyebrow">Platform · OLAJI</p>
        <h1 className="font-display text-3xl text-cream">Security alerts</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          An alert records that a finding was routed to named staff. In-app delivery always happens;
          external channels are used only when they are verified, and the alert page reports what
          each provider actually confirmed. Alerting never restricts the subject of an
          investigation.
        </p>
        <p className="text-xs text-muted">
          {formatCount(counts.open)} open · {formatCount(counts.unacknowledged)} unacknowledged ·{' '}
          {formatCount(counts.escalated)} escalated · {formatCount(counts.deliveryFailed)} delivery
          failures
        </p>
      </header>

      <MetricGrid>
        <MetricCard
          label="Open alerts"
          value={formatCount(counts.open)}
          detail="Not resolved or suppressed"
        />
        <MetricCard
          label="Unacknowledged"
          value={formatCount(counts.unacknowledged)}
          detail="Nobody has recorded seeing these"
          tone={counts.unacknowledged > 0 ? 'attention' : 'default'}
        />
        <MetricCard
          label="Escalated"
          value={formatCount(counts.escalated)}
          detail="Past their window or escalated by a reviewer"
          tone={counts.escalated > 0 ? 'attention' : 'default'}
        />
        <MetricCard
          label="Due to escalate"
          value={formatCount(counts.dueForEscalation)}
          detail="Maintenance escalates these on its next run"
          tone={counts.dueForEscalation > 0 ? 'attention' : 'default'}
        />
        <MetricCard
          label="Delivery failures"
          value={formatCount(counts.deliveryFailed)}
          detail="In-app delivery did not reach anyone"
          tone={counts.deliveryFailed > 0 ? 'attention' : 'default'}
        />
      </MetricGrid>

      <FormSection
        title="Filters"
        description="Each filter is a link, so the address bar always shows exactly what you are looking at."
      >
        <div className="space-y-4">
          <nav aria-label="Filter alerts by state" className="flex flex-wrap gap-2">
            <Link
              href={filterHref(current, { state: undefined })}
              aria-current={state ? undefined : 'page'}
              className={chipClass(!state)}
            >
              Any state
            </Link>
            {STATES.map((entry) => (
              <Link
                key={entry}
                href={filterHref(current, { state: entry })}
                aria-current={state === entry ? 'page' : undefined}
                className={chipClass(state === entry)}
              >
                {alertStateLabel(entry)}
              </Link>
            ))}
          </nav>

          <nav aria-label="Filter alerts by priority" className="flex flex-wrap gap-2">
            <Link
              href={filterHref(current, { priority: undefined })}
              aria-current={priority ? undefined : 'page'}
              className={chipClass(!priority)}
            >
              Any priority
            </Link>
            {PRIORITIES.map((entry) => (
              <Link
                key={entry}
                href={filterHref(current, { priority: entry })}
                aria-current={priority === entry ? 'page' : undefined}
                className={chipClass(priority === entry)}
              >
                {alertPriorityLabel(entry)}
              </Link>
            ))}
          </nav>

          <nav aria-label="Filter alerts by time range" className="flex flex-wrap gap-2">
            {RANGES.map((entry) => (
              <Link
                key={entry.key}
                href={filterHref(current, { range: entry.key })}
                aria-current={range.key === entry.key ? 'page' : undefined}
                className={chipClass(range.key === entry.key)}
              >
                {entry.label}
              </Link>
            ))}
          </nav>

          <nav aria-label="Filter alerts by category" className="flex flex-wrap gap-2">
            <Link
              href={filterHref(current, { category: undefined })}
              aria-current={category ? undefined : 'page'}
              className={chipClass(!category)}
            >
              Any category
            </Link>
            {CATEGORIES.map((entry) => (
              <Link
                key={entry}
                href={filterHref(current, { category: entry })}
                aria-current={category === entry ? 'page' : undefined}
                className={chipClass(category === entry)}
              >
                {categoryLabel(entry)}
              </Link>
            ))}
          </nav>

          {staff.length > 0 ? (
            <nav aria-label="Filter alerts by assignee" className="flex flex-wrap gap-2">
              <Link
                href={filterHref(current, { assignee: undefined })}
                aria-current={assignee ? undefined : 'page'}
                className={chipClass(!assignee)}
              >
                Any owner
              </Link>
              {staff.map((person) => (
                <Link
                  key={person.id}
                  href={filterHref(current, { assignee: person.id })}
                  aria-current={assignee === person.id ? 'page' : undefined}
                  className={chipClass(assignee === person.id)}
                >
                  {person.email}
                </Link>
              ))}
            </nav>
          ) : null}
        </div>
      </FormSection>

      <FormSection
        title="Alerts"
        description="Newest first, at most 100. Priority comes from the routing policy recorded on each alert; it is never typed in by hand."
      >
        {alerts.length === 0 ? (
          <EmptyState
            title={filtered ? 'Nothing matches these filters' : 'No alerts raised'}
            description={
              filtered
                ? 'No alert matches the state, priority, category, owner and range selected. Clear a filter to widen the view.'
                : 'An alert is raised when a finding crosses a policy threshold. None has been raised, which is the expected state on a quiet platform.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-sm">
              <caption className="sr-only">Security alerts, newest first</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Reference
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Signal
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Priority
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    State
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Owner
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Raised
                  </th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert) => (
                  <tr key={alert.id} className="border-b border-line/60 align-top">
                    <td className="py-2 font-mono text-xs whitespace-nowrap">
                      <Link
                        href={`/admin/security/alerts/${alert.id}`}
                        className="text-gold-300 underline-offset-4 hover:underline"
                      >
                        {alert.reference}
                      </Link>
                    </td>
                    <td className="py-2 text-muted-strong">
                      {eventTypeLabel(alert.signalType.replace(/_/g, '.'))}
                      <span className="block text-xs text-muted">
                        {categoryLabel(alert.category)} · {levelLabel(alert.level)} · severity{' '}
                        {alert.severity}/5 · confidence {alert.confidence}%
                      </span>
                    </td>
                    <td className="py-2">
                      <Badge variant={PRIORITY_BADGE[alert.priority]}>
                        {alertPriorityLabel(alert.priority)}
                      </Badge>
                    </td>
                    <td className="py-2">
                      <Badge variant={STATE_BADGE[alert.state]}>
                        {alertStateLabel(alert.state)}
                      </Badge>
                    </td>
                    <td className="py-2 text-xs text-muted">
                      {alert.assignedToEmail ?? 'Unassigned'}
                    </td>
                    <td className="py-2 text-right text-xs whitespace-nowrap text-muted">
                      {formatTimestamp(alert.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      <p className="text-xs leading-relaxed text-muted">
        Alert records and notes are visible to platform security staff only. An alert is not proof
        of fraud, and nothing on this page suspends, restricts or notifies the subject.
      </p>
    </div>
  );
}
