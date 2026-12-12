import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { OnCallEntryForm, OnCallRemoveForm } from '@/components/admin/security-channels';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import { ALERT_ESCALATION_POLICY, describeEscalation } from '@/modules/olaji/alert-routing';
import {
  listCurrentEscalations,
  listOnCallRoster,
  listRosterCandidates,
} from '@/modules/olaji/channels/on-call';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security on-call' };
export const dynamic = 'force-dynamic';

export default async function SecurityOnCallPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security on-call" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/on-call');
  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Security on-call</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          The on-call roster is limited to platform security staff.
        </p>
      </div>
    );
  }

  const db = getDb();
  const [roster, candidates, escalations, csrfToken] = await Promise.all([
    listOnCallRoster(db),
    listRosterCandidates(db),
    listCurrentEscalations(db, { limit: 25 }),
    getCsrfToken(),
  ]);

  const mayWrite = canWriteSecurity(viewer.context.actor);
  const open = escalations.filter((entry) => entry.state !== 'resolved');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform · Security</p>
        <h1 className="font-display text-3xl text-cream">On-call and escalation</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          An alert that nobody acknowledges inside its window escalates on its own, and the
          escalation goes to this roster rather than to everyone. Position 1 is contacted first.
          Being on the roster never widens what someone can see: every reviewer here can already
          read security alerts.
        </p>
        <p className="text-xs text-muted">
          Escalation policy v{ALERT_ESCALATION_POLICY.version} · {describeEscalation('high')} ·{' '}
          {describeEscalation('urgent')}
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <FormSection
            title="Roster"
            description="A person can only be added on a channel they have confirmed, so a roster entry is always reachable."
            actions={
              <Link
                href="/admin/security/channels"
                className="text-xs text-gold-300 underline-offset-4 hover:underline"
              >
                Channels and destinations
              </Link>
            }
          >
            {roster.length === 0 ? (
              <EmptyState
                title="The roster is empty"
                description="With no roster, an escalation still moves the alert and notifies the assignee in-app, but no outside channel is used."
              />
            ) : (
              <ul className="divide-y divide-line/60">
                {roster.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-cream">
                        {entry.displayName}{' '}
                        <span className="text-xs text-muted">{entry.email}</span>
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {entry.channel} · position {entry.position} ·{' '}
                        {entry.maskedDestination ?? 'no destination'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge
                        variant={
                          !entry.active
                            ? 'muted'
                            : entry.destinationVerified || entry.channel === 'in_app'
                              ? 'positive'
                              : 'warning'
                        }
                      >
                        {!entry.active
                          ? 'Paused'
                          : entry.destinationVerified || entry.channel === 'in_app'
                            ? 'Reachable'
                            : 'No confirmed destination'}
                      </Badge>
                      {mayWrite ? (
                        <OnCallRemoveForm
                          csrfToken={csrfToken}
                          userId={entry.userId}
                          channel={entry.channel}
                          label={entry.email}
                          disabled={!mayWrite}
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>
        </div>

        <FormSection
          title="Add to the roster"
          description="Moving someone to a position already held is allowed: position is an order, not a slot."
        >
          {mayWrite ? (
            <OnCallEntryForm
              csrfToken={csrfToken}
              reviewers={
                candidates.length > 0
                  ? candidates.map((candidate) => ({
                      value: candidate.id,
                      label: `${candidate.displayName} · ${candidate.email}`,
                    }))
                  : [{ value: '', label: 'No eligible reviewers' }]
              }
              channels={[
                { value: 'in_app', label: 'In-app' },
                { value: 'email', label: 'Email' },
                { value: 'sms', label: 'SMS' },
                { value: 'pager', label: 'Paging' },
              ]}
              disabled={!mayWrite}
            />
          ) : (
            <p className="text-xs text-muted">Only an administrator can change the roster.</p>
          )}
        </FormSection>
      </div>

      <FormSection
        title="Unresolved escalations"
        description="Open high and urgent alerts, newest escalation first. An alert leaves this list when it is resolved."
        actions={<Badge variant={open.length > 0 ? 'warning' : 'muted'}>{open.length} open</Badge>}
      >
        {escalations.length === 0 ? (
          <EmptyState
            title="Nothing is escalated"
            description="No open high or urgent alert is waiting on a reviewer."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
                  <th className="py-2 pr-4 font-medium">Alert</th>
                  <th className="py-2 pr-4 font-medium">Priority</th>
                  <th className="py-2 pr-4 font-medium">State</th>
                  <th className="py-2 pr-4 font-medium">Escalations</th>
                  <th className="py-2 pr-4 font-medium">Owner</th>
                  <th className="py-2 font-medium">Opened</th>
                </tr>
              </thead>
              <tbody>
                {escalations.map((entry) => (
                  <tr key={entry.id} className="border-b border-line/60">
                    <td className="py-3 pr-4">
                      <Link
                        href={`/admin/security/alerts/${entry.id}`}
                        className="font-mono text-xs text-gold-300 underline-offset-4 hover:underline"
                      >
                        {entry.reference}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-cream">{entry.priority}</td>
                    <td className="py-3 pr-4 text-muted-strong">{entry.state}</td>
                    <td className="py-3 pr-4 text-muted-strong">{entry.escalationCount}</td>
                    <td className="py-3 pr-4 text-muted">
                      {entry.assignedToEmail ?? 'Unassigned'}
                    </td>
                    <td className="py-3 text-muted">{formatTimestamp(entry.createdAt)}</td>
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
