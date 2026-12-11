import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { MetricCard, MetricGrid, formatCount } from '@/components/analytics/metric-card';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { ButtonLink } from '@/components/ui/button-link';
import { OrganisationNav } from '@/components/reviews/org-nav';
import { loadViewer } from '@/modules/identity/current-user';
import { getOrganisationForActor } from '@/modules/organisations/service';
import {
  buildOrganisationSecurityReport,
  listOrganisationAlerts,
  listOrganisationCases,
  listOrganisationFindings,
  listOrganisationSecurityActivity,
  listOrganisationSecurityEvents,
  listOrganisationSla,
  loadOrganisationSecurityOverview,
  loadOrganisationSecurityView,
} from '@/modules/olaji/organisation/console';
import {
  alertPriorityLabel,
  alertStateLabel,
  caseStatusLabel,
  categoryLabel,
  eventTypeLabel,
  levelLabel,
  reviewStatusLabel,
  trustLabel,
} from '@/modules/olaji/labels';
import { SLA_TARGET_LABELS } from '@/modules/olaji/sla/policy';
import type {
  RiskLevel,
  SecurityAlertPriority,
  SecurityAlertState,
  SecurityEventCategory,
  SecurityEventTrust,
  SecuritySlaState,
} from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation security' };
export const dynamic = 'force-dynamic';

const LEVEL_BADGE: Record<RiskLevel, BadgeVariant> = {
  critical: 'danger',
  high: 'warning',
  medium: 'muted',
  low: 'muted',
  informational: 'muted',
};

const SLA_BADGE: Record<SecuritySlaState, BadgeVariant> = {
  running: 'muted',
  paused: 'warning',
  met: 'positive',
  breached: 'danger',
};

const ALERT_BADGE: Record<SecurityAlertState, BadgeVariant> = {
  pending: 'muted',
  delivered: 'muted',
  ready: 'muted',
  acknowledged: 'positive',
  escalated: 'warning',
  delivery_failed: 'danger',
  resolved: 'positive',
  suppressed: 'muted',
};

function when(value: Date | string | null): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

export default async function OrganisationSecurityPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation security" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/security`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(
    db,
    viewer.context.actor,
    slug,
    'org.security.read',
  );
  if (!organisation) notFound();

  const actor = viewer.context.actor;
  const organisationId = organisation.id;

  const [view, overview, findings, cases, alerts, sla, events, activity, report] =
    await Promise.all([
      loadOrganisationSecurityView(db, { actor, organisationId }),
      loadOrganisationSecurityOverview(db, { actor, organisationId }),
      listOrganisationFindings(db, { actor, organisationId }),
      listOrganisationCases(db, { actor, organisationId }),
      listOrganisationAlerts(db, { actor, organisationId }),
      listOrganisationSla(db, { actor, organisationId }),
      listOrganisationSecurityEvents(db, { actor, organisationId }),
      listOrganisationSecurityActivity(db, { actor, organisationId }),
      buildOrganisationSecurityReport(db, {
        actor,
        organisationId,
        organisationName: organisation.name,
      }),
    ]);

  const nothingRecorded =
    report.findings.total === 0 &&
    report.events.total === 0 &&
    report.cases.total === 0 &&
    report.alerts.total === 0;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">{organisation.name}</p>
        <h1 className="font-display text-3xl text-cream">Security</h1>
        <p className="max-w-2xl text-sm text-muted">
          What CARAVAN records about this organisation. Platform investigations that also concern
          another organisation, a person or an integration are not shown here, and neither are case
          notes, evidence or staff names.
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="security" />
        <div className="flex flex-wrap gap-3 pt-1">
          <ButtonLink href={`/organisations/${organisation.slug}/security/export`}>
            Download summary (CSV)
          </ButtonLink>
          {view.canManage ? (
            <Link
              href={`/organisations/${organisation.slug}/security/settings`}
              className="rounded-sm border border-line px-4 py-2 text-sm text-cream hover:border-gold-500"
            >
              Security settings
            </Link>
          ) : null}
        </div>
      </header>

      {nothingRecorded ? (
        <EmptyState
          title="Nothing recorded yet"
          description="No security event, finding, investigation or alert concerns this organisation. This page shows real records only; nothing here is a placeholder."
        />
      ) : null}

      <FormSection
        title="At a glance"
        description="Counts of stored records for this organisation. Nothing is estimated or projected."
      >
        <MetricGrid>
          <MetricCard
            label="Security events (30 days)"
            value={formatCount(overview.events.last30Days)}
            detail={
              overview.events.lastEventAt
                ? `Most recent ${when(overview.events.lastEventAt)}`
                : 'No event in this window'
            }
          />
          <MetricCard
            label="Findings about this organisation"
            value={formatCount(overview.findings.total)}
            detail={`${formatCount(overview.findings.awaitingReview)} awaiting review`}
          />
          <MetricCard
            label="Investigations (exclusively yours)"
            value={formatCount(overview.cases.open)}
            detail={`${formatCount(overview.cases.closed)} resolved or closed`}
          />
          <MetricCard
            label="Alerts"
            value={formatCount(overview.alerts.total)}
            detail={`${formatCount(overview.alerts.open)} open · ${formatCount(overview.alerts.acknowledged)} acknowledged`}
          />
          <MetricCard
            label="Deadlines tracked"
            value={formatCount(overview.sla.tracked)}
            detail={`${formatCount(overview.sla.overdue)} past due · ${formatCount(overview.sla.breached)} breached`}
            tone={overview.sla.overdue > 0 || overview.sla.breached > 0 ? 'attention' : 'default'}
          />
        </MetricGrid>
      </FormSection>

      <FormSection
        title="Investigations"
        description="An investigation appears here only when every finding on it concerns this organisation. One that also concerns another subject stays with platform security."
      >
        {cases.rows.length === 0 ? (
          <p className="text-sm text-muted">
            No investigation concerns this organisation exclusively. Findings may still be part of a
            wider investigation, shown below without its reference.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {cases.rows.map((row) => (
              <li key={row.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm text-cream">
                    <span className="font-mono text-xs text-gold-300">{row.reference}</span>
                    {row.title ? ` · ${row.title}` : null}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Opened {when(row.openedAt)}
                    {row.closedAt ? ` · Closed ${when(row.closedAt)}` : null}
                  </p>
                  {row.resolution ? (
                    <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted-strong">
                      {row.resolution}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={LEVEL_BADGE[row.severity]}>{levelLabel(row.severity)}</Badge>
                  <Badge>{caseStatusLabel(row.status)}</Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Findings"
        description="Behaviour OLAJI noticed about this organisation. A finding is an observation under review, not a conclusion."
      >
        {findings.rows.length === 0 ? (
          <p className="text-sm text-muted">No finding names this organisation.</p>
        ) : (
          <ul className="divide-y divide-line">
            {findings.rows.map((row) => (
              <li key={row.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm text-cream">{row.signalName}</p>
                  <Badge variant={LEVEL_BADGE[row.level]}>{levelLabel(row.level)}</Badge>
                  <Badge>{reviewStatusLabel(row.reviewStatus)}</Badge>
                </div>
                <p className="text-xs text-muted">
                  {when(row.evaluatedAt)}
                  {row.caseReference ? ` · Investigation ${row.caseReference}` : null}
                  {row.inWiderInvestigation ? ' · Part of a wider investigation' : null}
                </p>
                {row.explanation ? (
                  <p className="max-w-2xl text-xs leading-relaxed text-muted-strong">
                    {row.explanation}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {findings.detail === 'summary' ? (
          <p className="mt-4 text-xs text-muted">
            This organisation shows members a summary. Owners and administrators see the full
            finding text.
          </p>
        ) : null}
      </FormSection>

      <FormSection
        title="Alerts"
        description="Alerts raised to platform staff about this organisation's findings. The staff member handling an alert is not shown."
      >
        {alerts.length === 0 ? (
          <p className="text-sm text-muted">No alert has been raised about this organisation.</p>
        ) : (
          <ul className="divide-y divide-line">
            {alerts.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <Badge variant={ALERT_BADGE[row.state]}>{alertStateLabel(row.state)}</Badge>
                <span className="text-muted">
                  {alertPriorityLabel(row.priority as SecurityAlertPriority)} priority
                </span>
                <span className="text-xs text-muted">
                  Raised {when(row.createdAt)}
                  {row.acknowledgedAt ? ` · Acknowledged ${when(row.acknowledgedAt)}` : null}
                  {row.resolvedAt ? ` · Resolved ${when(row.resolvedAt)}` : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Deadlines"
        description="The investigation deadlines CARAVAN holds for this organisation's cases."
      >
        {sla.length === 0 ? (
          <p className="text-sm text-muted">
            No deadline is tracked, because no investigation concerns this organisation exclusively.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {sla.map((row) => (
              <li
                key={`${row.caseReference}-${row.target}`}
                className="flex flex-wrap items-center gap-2 py-3 text-sm"
              >
                <span className="font-mono text-xs text-gold-300">{row.caseReference}</span>
                <span className="text-cream">{SLA_TARGET_LABELS[row.target]}</span>
                <Badge variant={SLA_BADGE[row.state]}>{row.state}</Badge>
                <span className="text-xs text-muted">
                  Due {when(row.dueAt)}
                  {row.metAt ? ` · Met ${when(row.metAt)}` : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Security events"
        description="Actions recorded against this organisation. Who performed an action is not shown here."
      >
        {events.length === 0 ? (
          <p className="text-sm text-muted">No security event is recorded for this organisation.</p>
        ) : (
          <ul className="divide-y divide-line">
            {events.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                <span className="text-cream">{eventTypeLabel(row.type)}</span>
                <span className="text-xs text-muted">
                  {categoryLabel(row.category as SecurityEventCategory)}
                </span>
                <Badge>{trustLabel(row.trust as SecurityEventTrust)}</Badge>
                <span className="ml-auto text-xs text-muted">{when(row.occurredAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Console activity"
        description="Changes to this organisation's security preferences and downloads of its report."
      >
        {activity.length === 0 ? (
          <p className="text-sm text-muted">
            No one has changed these preferences or exported the report.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {activity.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                <span className="text-cream">
                  {row.action === 'organisation.security_settings.updated'
                    ? 'Security preferences changed'
                    : 'Summary downloaded'}
                </span>
                <span className="text-xs text-muted">{row.actorName ?? 'Unknown account'}</span>
                <span className="ml-auto text-xs text-muted">{when(row.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>
    </div>
  );
}
