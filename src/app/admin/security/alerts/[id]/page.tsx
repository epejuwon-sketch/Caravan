import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  AlertAcknowledgeForm,
  AlertAssignForm,
  AlertEscalateForm,
  AlertLinkCaseForm,
  AlertNoteForm,
  AlertReopenForm,
  AlertResolveForm,
  AlertSuppressForm,
} from '@/components/admin/security-forms';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import type { SecurityAlertPriority } from '@/server/db/schema/enums';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import { getAlert } from '@/modules/olaji/alert-workflow';
import { listCaseQueue, listSecurityStaff } from '@/modules/olaji/case-workflow';
import {
  alertActivityLabel,
  alertPriorityLabel,
  alertStateLabel,
  categoryLabel,
  eventTypeLabel,
  levelLabel,
  reviewStatusLabel,
} from '@/modules/olaji/labels';
import { listAlertDeliveries } from '@/modules/olaji/channels/delivery';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security alert' };
export const dynamic = 'force-dynamic';

const PRIORITY_BADGE: Record<SecurityAlertPriority, BadgeVariant> = {
  low: 'muted',
  normal: 'muted',
  high: 'warning',
  urgent: 'danger',
};

const DECISION_KINDS = [
  'acknowledged',
  'escalated',
  'resolved',
  'reopened',
  'suppressed',
  'assigned',
];

export default async function AlertDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security alerts" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/alerts');

  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Security operations are limited to platform security staff.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const { id } = await params;
  const db = getDb();
  const [detail, csrfToken] = await Promise.all([getAlert(db, id), getCsrfToken()]);
  if (!detail) notFound();

  const canWrite = canWriteSecurity(viewer.context.actor);
  const [staff, cases] = canWrite
    ? await Promise.all([listSecurityStaff(db), listCaseQueue(db, { limit: 50 })])
    : [[], []];

  const canAcknowledge = detail.state === 'delivered' || detail.state === 'escalated';
  const canEscalate = detail.state === 'delivered' || detail.state === 'acknowledged';
  const canResolve = detail.state === 'acknowledged' || detail.state === 'escalated';
  const canSuppress =
    detail.state === 'pending' || detail.state === 'ready' || detail.state === 'delivery_failed';
  const canReopen = detail.state === 'resolved';
  const canEdit = detail.state !== 'suppressed';

  const outbound = await listAlertDeliveries(db, { alertId: detail.id });
  const delivery = detail.activity.filter(
    (entry) => entry.kind === 'delivered' || entry.kind === 'delivery_failed',
  );
  const decisions = detail.activity.filter((entry) => DECISION_KINDS.includes(entry.kind));

  return (
    <div className="container-page space-y-8 py-10">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/admin/security" className="text-gold-300 underline-offset-4 hover:underline">
          Security intelligence
        </Link>
        <span aria-hidden="true"> / </span>
        <Link
          href="/admin/security/alerts"
          className="text-gold-300 underline-offset-4 hover:underline"
        >
          Alerts
        </Link>
        <span aria-hidden="true"> / </span>
        <span className="font-mono">{detail.reference}</span>
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={PRIORITY_BADGE[detail.priority]}>
            {alertPriorityLabel(detail.priority)} priority
          </Badge>
          <Badge>{alertStateLabel(detail.state)}</Badge>
          <Badge variant="muted">{levelLabel(detail.level)}</Badge>
          {detail.assignedToEmail ? (
            <Badge variant="muted">Owned by {detail.assignedToEmail}</Badge>
          ) : (
            <Badge variant="muted">Unassigned</Badge>
          )}
        </div>
        <h1 className="font-display text-3xl text-cream">
          {eventTypeLabel(detail.signalType.replace(/_/g, '.'))}
        </h1>
        <p className="text-xs text-muted">
          Raised {formatTimestamp(detail.createdAt)} · {categoryLabel(detail.category)} · routing
          policy {detail.routingPolicyKey} v{detail.routingPolicyVersion}
        </p>
        {detail.caseRef ? (
          <p className="text-xs text-muted">
            Linked case:{' '}
            <Link
              href={`/admin/security/cases/${detail.caseRef.id}`}
              className="font-mono text-gold-300 underline-offset-4 hover:underline"
            >
              {detail.caseRef.reference}
            </Link>
          </p>
        ) : null}
      </header>

      <FormSection
        title="Why this alert"
        description="Severity and confidence are kept separate on purpose. Severity is potential impact; confidence is how sure the rule is."
      >
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-muted">Severity</dt>
            <dd className="mt-1 text-cream">{detail.severity}/5</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Confidence</dt>
            <dd className="mt-1 text-cream">{detail.confidence}%</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Finding review</dt>
            <dd className="mt-1 text-cream">{reviewStatusLabel(detail.finding.reviewStatus)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Evidence records</dt>
            <dd className="mt-1 text-cream">{detail.finding.evidenceCount}</dd>
          </div>
        </dl>

        <p className="mt-5 rounded-sm border border-line bg-ink-800 px-4 py-3 text-sm leading-relaxed text-muted-strong">
          <span className="block text-xs text-muted">Routing decision</span>
          {detail.routingExplanation}
        </p>

        <p className="mt-4 text-sm leading-relaxed text-muted-strong">
          {detail.finding.explanation}
        </p>
        <Link
          href={`/admin/security/findings/${detail.finding.id}`}
          className="mt-3 inline-block text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Open the source finding
        </Link>
      </FormSection>

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection
          title="Delivery"
          description="In-app delivery is written directly. External channels appear under outbound messages, with what each provider confirmed."
        >
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Attempts</dt>
              <dd className="mt-1 text-cream">{detail.deliveryAttempts}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Recipients reached</dt>
              <dd className="mt-1 text-cream">{detail.recipientCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Delivered</dt>
              <dd className="mt-1 text-cream">{formatTimestamp(detail.deliveredAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Last error</dt>
              <dd className="mt-1 break-words text-cream">{detail.lastDeliveryError ?? 'None'}</dd>
            </div>
          </dl>
          {delivery.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No delivery attempt recorded yet.</p>
          ) : (
            <ol className="mt-4 space-y-2">
              {delivery.map((entry) => (
                <li key={entry.id} className="border-l border-line pl-3">
                  <p className="text-xs text-muted">
                    {formatTimestamp(entry.createdAt)} · {alertActivityLabel(entry.kind)}
                  </p>
                  {entry.note ? <p className="text-sm text-muted-strong">{entry.note}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </FormSection>

        <FormSection
          title="Outbound messages"
          description="What this alert tried to send outside CARAVAN, and what each provider actually confirmed. A receipt is the only thing that says delivered."
        >
          {outbound.length === 0 ? (
            <p className="text-sm text-muted">
              No outbound message was planned for this alert. Channels that are not verified, and
              priorities whose plan is in-app only, produce no message.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
                    <th className="py-2 pr-4 font-medium">Channel</th>
                    <th className="py-2 pr-4 font-medium">Recipient</th>
                    <th className="py-2 pr-4 font-medium">State</th>
                    <th className="py-2 pr-4 font-medium">Tries</th>
                    <th className="py-2 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {outbound.map((row) => (
                    <tr key={row.id} className="border-b border-line/60 align-top">
                      <td className="py-2 pr-4 text-cream">
                        {row.channel}
                        {row.generation > 1 ? (
                          <span className="ml-1 text-xs text-muted">g{row.generation}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-4 text-muted-strong">{row.recipientEmail ?? '—'}</td>
                      <td className="py-2 pr-4 text-muted-strong">{row.state}</td>
                      <td className="py-2 pr-4 text-muted">{row.attempts}</td>
                      <td className="py-2 text-xs text-muted">
                        {row.lastError ?? row.outcomeNote ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </FormSection>

        <FormSection
          title="Acknowledgement and escalation"
          description="Who saw it, who owns it, and every escalation with its reason."
        >
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Acknowledged</dt>
              <dd className="mt-1 text-cream">
                {detail.acknowledgedAt
                  ? `${formatTimestamp(detail.acknowledgedAt)} by ${detail.acknowledgedByEmail ?? 'a removed account'}`
                  : 'Not yet'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Escalations</dt>
              <dd className="mt-1 text-cream">
                {detail.escalationCount}
                {detail.escalatedAt ? ` · last ${formatTimestamp(detail.escalatedAt)}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Resolved</dt>
              <dd className="mt-1 text-cream">{formatTimestamp(detail.resolvedAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Suppression reason</dt>
              <dd className="mt-1 text-cream">{detail.suppressionReason ?? 'Not suppressed'}</dd>
            </div>
          </dl>
          {detail.resolution ? (
            <p className="mt-4 rounded-sm border border-line bg-ink-800 px-4 py-3 text-sm text-muted-strong">
              <span className="block text-xs text-muted">Resolution</span>
              {detail.resolution}
            </p>
          ) : null}
          {decisions.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No decision recorded yet.</p>
          ) : (
            <ol className="mt-4 space-y-2">
              {decisions.map((entry) => (
                <li key={entry.id} className="border-l border-line pl-3">
                  <p className="text-xs text-muted">
                    {formatTimestamp(entry.createdAt)} · {entry.actorEmail ?? 'System'} ·{' '}
                    {alertActivityLabel(entry.kind)}
                  </p>
                  {entry.note ? (
                    <p className="text-sm leading-relaxed whitespace-pre-line text-muted-strong">
                      {entry.note}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </FormSection>
      </div>

      {canWrite ? (
        <div className="grid gap-6 lg:grid-cols-2">
          {canAcknowledge ? (
            <FormSection
              title="Acknowledge"
              description="Records that a person has seen this alert. It stays open until resolved."
            >
              <AlertAcknowledgeForm
                csrfToken={csrfToken}
                alertId={detail.id}
                staff={staff}
                currentAssignee={detail.assignedToUserId}
              />
            </FormSection>
          ) : null}

          {canEdit ? (
            <FormSection title="Assignment" description="Who is working this alert.">
              <AlertAssignForm
                csrfToken={csrfToken}
                alertId={detail.id}
                staff={staff}
                currentAssignee={detail.assignedToUserId}
              />
            </FormSection>
          ) : null}

          {canEscalate ? (
            <FormSection
              title="Escalate"
              description="Raises priority by one level and records why."
            >
              <AlertEscalateForm csrfToken={csrfToken} alertId={detail.id} />
            </FormSection>
          ) : null}

          {canResolve ? (
            <FormSection
              title="Resolve"
              description="Closes the alert with a written decision. It changes nobody's access."
            >
              <AlertResolveForm csrfToken={csrfToken} alertId={detail.id} />
            </FormSection>
          ) : null}

          {canReopen ? (
            <FormSection
              title="Reopen"
              description="The earlier resolution stays on the timeline; the alert returns to acknowledged."
            >
              <AlertReopenForm csrfToken={csrfToken} alertId={detail.id} />
            </FormSection>
          ) : null}

          {canSuppress ? (
            <FormSection
              title="Suppress"
              description="Only possible before delivery, and final. Use it when the alert should not reach anyone."
            >
              <AlertSuppressForm csrfToken={csrfToken} alertId={detail.id} />
            </FormSection>
          ) : null}

          {canEdit ? (
            <FormSection
              title="Operational note"
              description="What you checked, who you spoke to, what you ruled out."
            >
              <AlertNoteForm csrfToken={csrfToken} alertId={detail.id} />
            </FormSection>
          ) : null}

          {canEdit && !detail.caseRef ? (
            <FormSection
              title="Link to a case"
              description="Attach this alert to an existing enquiry."
            >
              <AlertLinkCaseForm csrfToken={csrfToken} alertId={detail.id} cases={cases} />
            </FormSection>
          ) : null}
        </div>
      ) : null}

      <FormSection
        title="Timeline"
        description="Every routing decision, delivery attempt, acknowledgement, escalation, note and resolution, newest first. Entries cannot be edited or deleted."
      >
        {detail.activity.length === 0 ? (
          <EmptyState
            title="No activity recorded"
            description="An alert normally records its creation immediately. An empty timeline means the record is incomplete, not that nothing happened."
          />
        ) : (
          <ol className="space-y-4">
            {detail.activity.map((entry) => (
              <li key={entry.id} className="border-l border-line pl-4">
                <p className="text-xs text-muted">
                  {formatTimestamp(entry.createdAt)} · {entry.actorEmail ?? 'System'} ·{' '}
                  {alertActivityLabel(entry.kind)}
                </p>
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
        Alert records, delivery history and notes are visible to platform security staff only. An
        alert is not proof of fraud; nothing here suspends, restricts or notifies the subject.
      </p>
    </div>
  );
}
