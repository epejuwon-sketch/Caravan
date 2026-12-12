import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  AttachFindingForm,
  CaseAssignForm,
  CaseNoteForm,
  CaseSeverityForm,
  CaseTransitionForm,
  DetachFindingForm,
} from '@/components/admin/security-forms';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import type { RiskLevel, SecurityCaseStatus } from '@/server/db/schema/enums';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import {
  CASE_TRANSITIONS,
  getCase,
  listSecurityStaff,
  listUnattachedFindings,
} from '@/modules/olaji/case-workflow';
import { caseStatusLabel, levelLabel } from '@/modules/olaji/labels';
import {
  AcknowledgeCaseForm,
  EscalationAcknowledgeForm,
  EscalationResolveForm,
  PauseSlaForm,
  RelationshipForm,
  ResumeSlaForm,
  SuggestRelationshipsForm,
  WithdrawRelationshipForm,
} from '@/components/admin/investigation-forms';
import { assignmentHistory } from '@/modules/olaji/investigations';
import {
  RELATIONSHIP_TYPE_LABELS,
  listCaseRelationships,
  listRelationshipCandidates,
} from '@/modules/olaji/relationships';
import { getSlaDetail } from '@/modules/olaji/sla/clock';
import { listEscalations } from '@/modules/olaji/sla/escalation';
import {
  SLA_PRIORITY_LABELS,
  SLA_TARGET_LABELS,
  describeSlaState,
  formatDuration,
} from '@/modules/olaji/sla/policy';
import type { SecuritySlaTarget } from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Investigation case' };
export const dynamic = 'force-dynamic';

const SEVERITY_BADGE: Record<RiskLevel, BadgeVariant> = {
  informational: 'muted',
  low: 'muted',
  medium: 'warning',
  high: 'danger',
  critical: 'danger',
};

const ACTIVITY_LABEL: Record<string, string> = {
  opened: 'Case opened',
  note: 'Note',
  status_change: 'Status changed',
  assignment: 'Assignment',
  severity_change: 'Severity changed',
  finding_linked: 'Finding attached',
  finding_unlinked: 'Finding removed',
  resolution: 'Resolved or closed',
  acknowledged: 'Acknowledged',
  relationship_linked: 'Relationship recorded',
  relationship_withdrawn: 'Relationship withdrawn',
  sla_paused: 'SLA clock paused',
  sla_resumed: 'SLA clock resumed',
  sla_escalated: 'SLA escalation raised',
};

function when(date: Date | null): string {
  if (!date) return '—';
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

export default async function CaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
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
          Investigation records are limited to platform security staff.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const { id } = await params;
  const db = getDb();
  const [detail, csrfToken] = await Promise.all([getCase(db, id), getCsrfToken()]);
  if (!detail) notFound();

  const canWrite = canWriteSecurity(viewer.context.actor);
  const actor = viewer.context.actor;
  const [staff, unattached, relationships, relationshipCandidates, sla, escalations, ownership] =
    await Promise.all([
      canWrite ? listSecurityStaff(db) : Promise.resolve([]),
      canWrite ? listUnattachedFindings(db) : Promise.resolve([]),
      listCaseRelationships(db, { actor, caseId: detail.id }),
      canWrite ? listRelationshipCandidates(db, { actor, caseId: detail.id }) : Promise.resolve([]),
      getSlaDetail(db, { actor, caseId: detail.id }),
      listEscalations(db, { caseId: detail.id, limit: 20 }),
      assignmentHistory(db, { actor, caseId: detail.id, limit: 10 }),
    ]);
  const allowed: readonly SecurityCaseStatus[] = CASE_TRANSITIONS[detail.status];

  return (
    <div className="container-page space-y-8 py-10">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/admin/security" className="text-gold-300 underline-offset-4 hover:underline">
          Security intelligence
        </Link>
        <span aria-hidden="true"> / </span>
        <Link
          href="/admin/security/cases"
          className="text-gold-300 underline-offset-4 hover:underline"
        >
          Cases
        </Link>
        <span aria-hidden="true"> / </span>
        <span className="font-mono">{detail.reference}</span>
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={SEVERITY_BADGE[detail.severity]}>{levelLabel(detail.severity)}</Badge>
          <Badge>{caseStatusLabel(detail.status)}</Badge>
          {detail.assignedToEmail ? (
            <Badge variant="muted">Assigned to {detail.assignedToEmail}</Badge>
          ) : (
            <Badge variant="muted">Unassigned</Badge>
          )}
        </div>
        <h1 className="font-display text-3xl text-cream">{detail.title}</h1>
        {detail.summary ? (
          <p className="max-w-3xl text-sm leading-relaxed text-muted-strong">{detail.summary}</p>
        ) : null}
        <p className="text-xs text-muted">
          Opened {when(detail.openedAt)}
          {detail.closedAt ? ` · Closed ${when(detail.closedAt)}` : ''}
          {detail.assignedAt ? ` · Assigned ${when(detail.assignedAt)}` : ''}
        </p>
        {detail.resolution ? (
          <p className="rounded-sm border border-line bg-ink-800 px-4 py-3 text-sm text-muted-strong">
            <span className="block text-xs text-muted">Resolution</span>
            {detail.resolution}
          </p>
        ) : null}
      </header>

      <FormSection
        title="Findings on this case"
        description="A case is only as strong as the findings behind it. Every finding keeps its own explanation and evidence."
      >
        {detail.findings.length === 0 ? (
          <EmptyState
            title="No findings attached"
            description="This case was opened without findings. Attach one below when the evidence exists; a case with none is a placeholder, not a conclusion."
          />
        ) : (
          <ul className="space-y-3">
            {detail.findings.map((finding) => (
              <li key={finding.id} className="rounded-sm border border-line bg-ink-900/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={SEVERITY_BADGE[finding.level]}>{levelLabel(finding.level)}</Badge>
                  <span className="text-sm font-medium text-cream">
                    {finding.signalType.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted-strong">
                  {finding.explanation}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {finding.evidenceCount} evidence record(s) · evaluated {when(finding.evaluatedAt)}
                </p>
                <Link
                  href={`/admin/security/findings/${finding.id}`}
                  className="mt-3 inline-block text-sm text-gold-300 underline-offset-4 hover:underline"
                >
                  Open finding
                </Link>
                {canWrite ? (
                  <div className="mt-4 border-t border-line/60 pt-4">
                    <DetachFindingForm
                      csrfToken={csrfToken}
                      caseId={detail.id}
                      findingId={finding.id}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canWrite ? (
          <div className="mt-6 border-t border-line/60 pt-6">
            <AttachFindingForm csrfToken={csrfToken} caseId={detail.id} findings={unattached} />
          </div>
        ) : null}
      </FormSection>

      {canWrite ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <FormSection
            title="Status"
            description="Only the moves the workflow allows are offered. Each one needs a reason."
          >
            <CaseTransitionForm csrfToken={csrfToken} caseId={detail.id} allowed={allowed} />
          </FormSection>

          <FormSection title="Assignment" description="Who is working this case.">
            <CaseAssignForm
              csrfToken={csrfToken}
              caseId={detail.id}
              staff={staff}
              currentAssignee={detail.assignedToUserId}
            />
          </FormSection>

          <FormSection
            title="Severity"
            description="Potential impact if the behaviour is real. Reviewers may correct what a rule inferred."
          >
            <CaseSeverityForm csrfToken={csrfToken} caseId={detail.id} current={detail.severity} />
          </FormSection>

          <FormSection
            title="Investigation note"
            description="What you checked, who you spoke to, what you ruled out."
          >
            <CaseNoteForm csrfToken={csrfToken} caseId={detail.id} />
          </FormSection>
        </div>
      ) : null}

      {sla ? (
        <FormSection
          title="Investigation SLA"
          description={`Targets come from policy ${sla.clock.policyKey} v${sla.clock.policyVersion}, fixed when the clock started. A target is met only when its timestamp exists and falls inside the deadline.`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={sla.status.state === 'breached' ? 'danger' : 'muted'}>
              {SLA_PRIORITY_LABELS[sla.status.priority]}
            </Badge>
            <Badge variant={sla.status.state === 'breached' ? 'danger' : 'muted'}>
              {sla.status.state}
            </Badge>
            <span className="text-xs text-muted" data-testid="sla-summary">
              {describeSlaState(sla.status)}
            </span>
          </div>

          <p className="mt-2 text-xs text-muted">
            Clock started {when(sla.clock.startedAt)} · cycle {sla.clock.cycle} · paused time{' '}
            {formatDuration(sla.clock.pausedSeconds * 1_000)}
          </p>

          <ul className="mt-4 space-y-2 text-sm">
            {sla.status.targets.map((target) => (
              <li
                key={target.target}
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line/40 pb-2"
              >
                <span className="text-muted-strong">
                  {SLA_TARGET_LABELS[target.target as SecuritySlaTarget]}
                </span>
                <span className="text-xs text-muted">
                  {target.state === 'met'
                    ? `met ${formatDuration(target.marginMs)} inside the deadline`
                    : target.state === 'breached'
                      ? `${formatDuration(target.lateMs)} late`
                      : target.state === 'missing'
                        ? 'not recorded before the case closed'
                        : target.state === 'due_soon'
                          ? `due ${when(target.dueAt)} · ${formatDuration(target.remainingMs)} left`
                          : `due ${when(target.dueAt)}`}
                </span>
              </li>
            ))}
          </ul>

          {canWrite ? (
            <div className="mt-5 grid gap-4 border-t border-line/60 pt-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs tracking-wide text-muted uppercase">Acknowledge</h3>
                <div className="mt-2">
                  <AcknowledgeCaseForm
                    csrfToken={csrfToken}
                    caseId={detail.id}
                    alreadyAcknowledged={Boolean(sla.clock.acknowledgedAt)}
                  />
                </div>
              </div>
              <div>
                <h3 className="text-xs tracking-wide text-muted uppercase">Clock</h3>
                <div className="mt-2">
                  {sla.clock.state === 'paused' ? (
                    <ResumeSlaForm csrfToken={csrfToken} caseId={detail.id} />
                  ) : (
                    <PauseSlaForm csrfToken={csrfToken} caseId={detail.id} />
                  )}
                </div>
              </div>
            </div>
          ) : null}

          <h3 className="mt-5 text-xs tracking-wide text-muted uppercase">Pause history</h3>
          {sla.events.filter((event) => event.kind === 'paused' || event.kind === 'resumed')
            .length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              The clock has never been paused. A pause needs a reason and appears here with the
              person who made it.
            </p>
          ) : (
            <ol className="mt-2 space-y-2 text-sm">
              {sla.events
                .filter((event) => event.kind === 'paused' || event.kind === 'resumed')
                .map((event) => (
                  <li key={event.id} className="border-l border-line pl-3">
                    <p className="text-xs text-muted">
                      {when(event.createdAt)} · {event.kind}
                    </p>
                    {event.reason ? <p className="text-muted-strong">{event.reason}</p> : null}
                  </li>
                ))}
            </ol>
          )}

          <h3 className="mt-5 text-xs tracking-wide text-muted uppercase">Escalations</h3>
          {escalations.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              None. The watcher raises one when a deadline is close or has passed.
            </p>
          ) : (
            <ul className="mt-2 space-y-3">
              {escalations.map((escalation) => (
                <li key={escalation.id} className="rounded-sm border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={escalation.kind === 'breach' ? 'danger' : 'warning'}>
                      {escalation.kind === 'breach' ? 'Breach' : 'Due soon'}
                    </Badge>
                    <span className="text-xs text-muted-strong">
                      {SLA_TARGET_LABELS[escalation.target]} · {escalation.state}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    Raised {when(escalation.raisedAt)} · {escalation.deliveryNote}
                  </p>
                  {escalation.resolutionNote ? (
                    <p className="mt-1 text-sm text-muted-strong">{escalation.resolutionNote}</p>
                  ) : null}
                  {canWrite && escalation.state !== 'resolved' ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {escalation.state === 'open' ? (
                        <EscalationAcknowledgeForm
                          csrfToken={csrfToken}
                          escalationId={escalation.id}
                          caseId={detail.id}
                        />
                      ) : null}
                      <EscalationResolveForm
                        csrfToken={csrfToken}
                        escalationId={escalation.id}
                        caseId={detail.id}
                      />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      ) : null}

      <FormSection
        title="Related cases"
        description="Links between investigations. A suggestion is inert until a person confirms it, and the service refuses a link the evidence does not support."
      >
        {relationships.length === 0 ? (
          <EmptyState
            title="No related cases"
            description="Nothing links this case to another yet. Correlation proposes links it can justify from shared references; you can also record one by hand."
          />
        ) : (
          <ul className="space-y-3">
            {relationships.map((relationship) => (
              <li
                key={relationship.id}
                className="rounded-sm border border-line bg-ink-900/40 p-4"
                data-testid="case-relationship"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      relationship.status === 'confirmed'
                        ? 'muted'
                        : relationship.status === 'withdrawn'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {relationship.status}
                  </Badge>
                  <Badge variant="muted">{RELATIONSHIP_TYPE_LABELS[relationship.type]}</Badge>
                  <Link
                    href={`/admin/security/cases/${relationship.otherCaseId}`}
                    className="text-sm text-gold-300 underline-offset-4 hover:underline"
                  >
                    {relationship.otherReference}
                  </Link>
                  <span className="text-xs text-muted">{relationship.otherTitle}</span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted-strong">
                  {relationship.rationale}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {relationship.origin === 'correlation'
                    ? 'Suggested by correlation'
                    : 'Recorded by an operator'}
                  {relationship.confirmedAt ? ` · confirmed ${when(relationship.confirmedAt)}` : ''}
                  {relationship.withdrawnAt ? ` · withdrawn ${when(relationship.withdrawnAt)}` : ''}
                </p>
                {relationship.withdrawalReason ? (
                  <p className="mt-1 text-xs text-muted">
                    Withdrawn because: {relationship.withdrawalReason}
                  </p>
                ) : null}
                {canWrite && relationship.status !== 'withdrawn' ? (
                  <div className="mt-3 border-t border-line/60 pt-3">
                    <WithdrawRelationshipForm
                      csrfToken={csrfToken}
                      relationshipId={relationship.id}
                      caseId={detail.id}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canWrite ? (
          <div className="mt-6 grid gap-6 border-t border-line/60 pt-6 lg:grid-cols-2">
            <RelationshipForm
              csrfToken={csrfToken}
              caseId={detail.id}
              candidates={relationshipCandidates}
            />
            <SuggestRelationshipsForm csrfToken={csrfToken} caseId={detail.id} />
          </div>
        ) : null}
      </FormSection>

      <FormSection
        title="Ownership history"
        description="Every assignment and reassignment, with the reason recorded at the time."
      >
        {ownership.length === 0 ? (
          <p className="text-sm text-muted">This case has never been reassigned.</p>
        ) : (
          <ol className="space-y-2 text-sm">
            {ownership.map((entry, index) => (
              <li
                key={`${entry.createdAt.toISOString()}-${index}`}
                className="border-l border-line pl-3"
              >
                <p className="text-xs text-muted">
                  {when(entry.createdAt)} · {entry.actorEmail ?? 'System'}
                </p>
                {entry.note ? <p className="text-muted-strong">{entry.note}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </FormSection>

      <FormSection
        title="Timeline"
        description="Every status change, assignment, severity change, finding link and note, newest first. Entries cannot be edited or deleted."
      >
        {detail.activity.length === 0 ? (
          <p className="text-sm text-muted">No activity recorded.</p>
        ) : (
          <ol className="space-y-4">
            {detail.activity.map((entry) => (
              <li key={entry.id} className="border-l border-line pl-4">
                <p className="text-xs text-muted">
                  {when(entry.createdAt)} · {entry.actorEmail ?? 'System'} ·{' '}
                  {ACTIVITY_LABEL[entry.kind] ?? entry.kind}
                </p>
                {entry.fromStatus && entry.toStatus ? (
                  <p className="mt-1 text-sm text-cream">
                    {caseStatusLabel(entry.fromStatus)} → {caseStatusLabel(entry.toStatus)}
                  </p>
                ) : null}
                {entry.note ? (
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-line text-muted-strong">
                    {entry.note}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </FormSection>

      <p className="text-xs leading-relaxed text-muted">
        Case records are visible to platform security staff only. Nothing on this page changes a
        subject&apos;s access, and no note here is shown to the subject or to their organisation.
      </p>
    </div>
  );
}
