import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  DecideProposalForm,
  ExecuteProposalForm,
  RecoveryTaskForm,
  RestoreProposalForm,
  SubmitProposalForm,
} from '@/components/admin/security-responses';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform, type Permission } from '@/modules/identity/permissions';
import { canApproveSecurity, canReadSecurity, canWriteSecurity } from '@/modules/olaji/access';
import {
  describeApproval,
  describeContainment,
  describeExecution,
  findResponseAction,
} from '@/modules/olaji/response/catalogue';
import {
  ACTION_LABELS,
  RECOVERY_STATE_LABELS,
  RESPONSE_STATUS_BADGE,
  RESPONSE_STATUS_LABELS,
  TARGET_TYPE_LABELS,
  responseActivityLabel,
} from '@/modules/olaji/response/labels';
import { payloadHashMatches, shortHash } from '@/modules/olaji/response/payload';
import { loadProposalDetail } from '@/modules/olaji/response/queue';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security response' };
export const dynamic = 'force-dynamic';

const RECOVERY_BADGE: Record<string, BadgeVariant> = {
  not_required: 'muted',
  pending: 'warning',
  restored: 'positive',
  conflicted: 'danger',
  task_open: 'danger',
};

export default async function ResponseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security response" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/responses');
  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Security response</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Proposed security responses are limited to platform security staff.
        </p>
      </div>
    );
  }

  const { id } = await params;
  const db = getDb();
  const detail = await loadProposalDetail(db, id);
  if (!detail) notFound();

  const csrfToken = await getCsrfToken();
  const { proposal } = detail;
  const definition = findResponseAction(proposal.action);
  const mayWrite = canWriteSecurity(viewer.context.actor);
  const mayApprove = canApproveSecurity(viewer.context.actor);
  const isRequester = proposal.requestedByUserId === viewer.context.actor.userId;
  const integrity = payloadHashMatches(proposal);
  const approvalsBound = detail.approvals.filter(
    (approval) => approval.payloadHash === proposal.payloadHash && approval.decision === 'approved',
  ).length;
  const expired = Boolean(
    proposal.expiresAt && proposal.expiresAt.getTime() <= detail.evaluatedAt.getTime(),
  );
  const missingPermissions =
    definition?.executorPermissions.filter(
      (permission) => !canPlatform(viewer.context.actor.platformRole, permission as Permission),
    ) ?? [];

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">
          <Link
            href="/admin/security/responses"
            className="text-gold-300 underline-offset-4 hover:underline"
          >
            Security responses
          </Link>{' '}
          · {proposal.reference}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{ACTION_LABELS[proposal.action]}</h1>
          <Badge variant={RESPONSE_STATUS_BADGE[proposal.status]}>
            {RESPONSE_STATUS_LABELS[proposal.status]}
          </Badge>
          {integrity ? (
            <Badge variant="positive">Payload intact</Badge>
          ) : (
            <Badge variant="danger">Payload does not match</Badge>
          )}
        </div>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          Requested by {detail.requesterName ?? 'an unknown account'} (
          {detail.requesterEmail ?? 'unknown'}) on {formatTimestamp(proposal.createdAt)}.
          {proposal.status === 'approved'
            ? ' Approved is not executed: nothing has changed on the target yet.'
            : null}
          {proposal.status === 'completed'
            ? ' This action has run; the result below is what the underlying service reported.'
            : null}
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <FormSection
            title="Scope"
            description="Exactly one record. If this is the wrong record, a new proposal is needed; a submitted one cannot be re-pointed."
          >
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <Detail label="Target type" value={TARGET_TYPE_LABELS[proposal.targetType]} />
              <Detail label="Target" value={proposal.targetLabel} />
              <Detail
                label="Target identifier"
                value={<span className="font-mono text-xs">{proposal.targetId}</span>}
              />
              <Detail
                label="Subject account"
                value={
                  proposal.subjectUserId ? (
                    <span className="font-mono text-xs">{proposal.subjectUserId}</span>
                  ) : (
                    'No account attached'
                  )
                }
              />
              <Detail
                label="Justified by"
                value={
                  <Link
                    href={`/admin/security/findings/${proposal.findingId}`}
                    className="text-gold-300 underline-offset-4 hover:underline"
                  >
                    {detail.findingSignal ?? 'finding'}
                  </Link>
                }
              />
              <Detail
                label="Case"
                value={
                  detail.caseReference && proposal.caseId ? (
                    <Link
                      href={`/admin/security/cases/${proposal.caseId}`}
                      className="text-gold-300 underline-offset-4 hover:underline"
                    >
                      {detail.caseReference}
                    </Link>
                  ) : (
                    'Not attached'
                  )
                }
              />
              <Detail
                label="Alert"
                value={
                  detail.alertReference && proposal.alertId ? (
                    <Link
                      href={`/admin/security/alerts/${proposal.alertId}`}
                      className="text-gold-300 underline-offset-4 hover:underline"
                    >
                      {detail.alertReference}
                    </Link>
                  ) : (
                    'Not attached'
                  )
                }
              />
              <Detail
                label="Evidence references"
                value={
                  proposal.evidenceRefs.length > 0 ? proposal.evidenceRefs.join(', ') : 'None given'
                }
              />
            </dl>
            <div className="mt-4 space-y-2">
              <p className="text-xs tracking-wide text-muted uppercase">Reason</p>
              <p className="text-sm leading-relaxed text-cream">{proposal.reason}</p>
            </div>
          </FormSection>

          <FormSection
            title="What this action does"
            description="Read this before approving. The same words are shown to every approver."
          >
            <p className="text-sm leading-relaxed text-cream">{definition?.consequences}</p>
            <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <Detail
                label="Approval required"
                value={definition ? describeApproval(definition) : '—'}
              />
              <Detail
                label="Reversible"
                value={definition ? describeContainment(definition) : '—'}
              />
              <Detail label="Execution" value={definition ? describeExecution(definition) : '—'} />
              <Detail
                label="Recovery"
                value={definition?.recoveryNote ?? 'No recovery path is defined.'}
              />
            </dl>
          </FormSection>

          <FormSection
            title="Approvals"
            description={`${approvalsBound} of ${proposal.requiredApprovals} independent approvals, bound to payload ${shortHash(
              proposal.payloadHash,
            )}.`}
          >
            {detail.approvals.length === 0 ? (
              <p className="text-sm text-muted">Nobody has decided yet.</p>
            ) : (
              <ul className="divide-y divide-line/60 text-sm">
                {detail.approvals.map((approval) => (
                  <li key={approval.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={approval.decision === 'approved' ? 'positive' : 'danger'}>
                        {approval.decision === 'approved' ? 'Approved' : 'Rejected'}
                      </Badge>
                      <span className="text-cream">
                        {approval.approverName ?? 'unknown'} ({approval.approverEmail ?? 'unknown'})
                      </span>
                      <span className="text-xs text-muted">
                        {formatTimestamp(approval.decidedAt)}
                      </span>
                      {approval.payloadHash === proposal.payloadHash ? null : (
                        <Badge variant="danger">Bound to a different payload</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{approval.reason}</p>
                  </li>
                ))}
              </ul>
            )}
            {isRequester ? (
              <p className="mt-3 text-xs text-muted">
                You requested this response, so you cannot approve or reject it. Another approver
                must decide.
              </p>
            ) : null}
          </FormSection>

          <FormSection
            title="Execution"
            description="Approval is not execution. The target is re-read immediately before anything runs."
          >
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <Detail label="Execution attempts" value={String(proposal.executionAttempts)} />
              <Detail
                label="Executed at"
                value={proposal.executedAt ? formatTimestamp(proposal.executedAt) : 'Not executed'}
              />
              <Detail
                label="Containment until"
                value={
                  proposal.containmentUntil
                    ? formatTimestamp(proposal.containmentUntil)
                    : 'No containment window'
                }
              />
              <Detail
                label="Recovery"
                value={
                  <span className="flex items-center gap-2">
                    <Badge variant={RECOVERY_BADGE[proposal.recoveryState] ?? 'muted'}>
                      {RECOVERY_STATE_LABELS[proposal.recoveryState]}
                    </Badge>
                  </span>
                }
              />
            </dl>
            {proposal.failureReason ? (
              <p className="mt-3 rounded-sm border border-red-800/60 bg-red-500/10 p-3 text-xs text-red-300">
                {proposal.failureReason}
              </p>
            ) : null}
            {proposal.executionResult ? (
              <pre className="mt-3 overflow-x-auto rounded-sm border border-line bg-ink-950 p-3 text-xs text-muted">
                {JSON.stringify(proposal.executionResult, null, 2)}
              </pre>
            ) : null}
            {detail.recoveryTask ? (
              <div className="mt-4 space-y-3 rounded-sm border border-amber-700/60 bg-amber-500/10 p-3">
                <p className="text-xs font-semibold tracking-wide text-amber-200 uppercase">
                  Recovery task · {detail.recoveryTask.status}
                </p>
                <p className="text-xs leading-relaxed text-amber-100">
                  {detail.recoveryTask.reason}
                </p>
                {detail.recoveryTask.status === 'open' ? (
                  <RecoveryTaskForm
                    csrfToken={csrfToken}
                    proposalId={proposal.id}
                    taskId={detail.recoveryTask.id}
                    disabledReason={
                      mayWrite
                        ? missingPermissions.length > 0
                          ? `Closing this needs the ${missingPermissions.join(', ')} permission.`
                          : null
                        : 'Only platform security staff can close a recovery task.'
                    }
                  />
                ) : (
                  <p className="text-xs text-amber-100">
                    Closed {formatTimestamp(detail.recoveryTask.resolvedAt)} —{' '}
                    {detail.recoveryTask.resolutionNote ?? 'no note'}
                  </p>
                )}
              </div>
            ) : null}
          </FormSection>

          <FormSection
            title="Timeline"
            description="Every transition, with who made it and why. System entries have no actor."
          >
            <ol className="space-y-3 text-sm">
              {detail.activity.map((entry) => (
                <li key={entry.id} className="border-l border-line pl-3">
                  <p className="text-cream">{responseActivityLabel(entry.kind)}</p>
                  <p className="text-xs text-muted">
                    {formatTimestamp(entry.createdAt)} ·{' '}
                    {entry.actorName ?? entry.actorEmail ?? 'system'}
                  </p>
                  {entry.note ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted-strong">{entry.note}</p>
                  ) : null}
                </li>
              ))}
            </ol>
          </FormSection>
        </div>

        <aside className="space-y-6">
          <FormSection
            title="Payload integrity"
            description="The digest binds the action, the target and the state observed when it was submitted."
          >
            <p className="font-mono text-xs break-all text-muted-strong">{proposal.payloadHash}</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {integrity
                ? 'The stored facts still produce this digest. An approval is only counted when it is bound to it.'
                : 'The stored facts no longer produce this digest, so no approval counts and execution will refuse.'}
            </p>
            <p className="mt-2 text-xs text-muted">
              Window: {proposal.expiresAt ? formatTimestamp(proposal.expiresAt) : 'not submitted'}
              {expired ? ' · closed' : ''}
            </p>
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-gold-300">Observed state</summary>
              <pre className="mt-2 overflow-x-auto rounded-sm border border-line bg-ink-950 p-2 text-xs text-muted">
                {JSON.stringify(proposal.expectedState, null, 2)}
              </pre>
            </details>
          </FormSection>

          <FormSection
            title="Controls"
            description="Each control is only offered where the current status and your permissions allow it."
          >
            <div className="space-y-4">
              {proposal.status === 'draft' ? (
                mayWrite ? (
                  <SubmitProposalForm csrfToken={csrfToken} proposalId={proposal.id} />
                ) : (
                  <p className="text-xs text-muted">
                    Only platform security staff can submit a draft.
                  </p>
                )
              ) : null}

              {proposal.status === 'submitted' ? (
                <DecideProposalForm
                  csrfToken={csrfToken}
                  proposalId={proposal.id}
                  disabledReason={
                    !mayApprove
                      ? 'Approving a security response is limited to designated approvers.'
                      : isRequester
                        ? 'You requested this response, so you cannot decide it.'
                        : expired
                          ? 'The approval window has closed.'
                          : null
                  }
                />
              ) : null}

              {proposal.status === 'approved' ? (
                <ExecuteProposalForm
                  csrfToken={csrfToken}
                  proposalId={proposal.id}
                  irreversible={definition ? !definition.reversible : true}
                  disabledReason={
                    !mayWrite
                      ? 'Only platform security staff can execute a response.'
                      : isRequester
                        ? 'You requested this response, so you cannot execute it.'
                        : expired
                          ? 'The approval window has closed.'
                          : missingPermissions.length > 0
                            ? `Executing this needs the ${missingPermissions.join(', ')} permission as well.`
                            : null
                  }
                />
              ) : null}

              {proposal.status === 'completed' && definition?.reversible ? (
                <RestoreProposalForm
                  csrfToken={csrfToken}
                  proposalId={proposal.id}
                  disabledReason={
                    !mayWrite
                      ? 'Only platform security staff can lift containment.'
                      : proposal.recoveryState === 'restored'
                        ? 'This response is already restored.'
                        : missingPermissions.length > 0
                          ? `Lifting this needs the ${missingPermissions.join(', ')} permission as well.`
                          : null
                  }
                />
              ) : null}

              {['rejected', 'expired', 'failed'].includes(proposal.status) ? (
                <p className="text-xs leading-relaxed text-muted">
                  This proposal cannot run. A new proposal is the only way forward; nothing here can
                  be revived.
                </p>
              ) : null}
            </div>
          </FormSection>

          <FormSection title="History rules" description="Why the controls look like this.">
            <ul className="space-y-2 text-xs leading-relaxed text-muted">
              <li>The requester never decides or executes their own proposal.</li>
              <li>Two independent approvals are needed for broad actions.</li>
              <li>An approval expires with the window and cannot be reused.</li>
              <li>A rejected, expired or failed proposal cannot be revived.</li>
              <li>The scheduler never stands in for a permission it cannot hold.</li>
            </ul>
          </FormSection>
        </aside>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs tracking-wide text-muted uppercase">{label}</dt>
      <dd className="mt-1 break-words text-cream">{value}</dd>
    </div>
  );
}
