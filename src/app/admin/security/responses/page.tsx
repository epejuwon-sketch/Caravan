import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { DirectProposalForm } from '@/components/admin/security-responses';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/access';
import {
  RESPONSE_ACTIONS,
  RESPONSE_POLICY,
  describeApproval,
  describeContainment,
  describeExecution,
} from '@/modules/olaji/response/catalogue';
import {
  ACTION_LABELS,
  RESPONSE_STATUS_BADGE,
  RESPONSE_STATUS_LABELS,
  TARGET_TYPE_LABELS,
} from '@/modules/olaji/response/labels';
import { listOpenRecoveryTasks } from '@/modules/olaji/response/containment';
import { listProposalQueue, responseSummary } from '@/modules/olaji/response/queue';
import type { SecurityResponseStatus } from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security responses' };
export const dynamic = 'force-dynamic';

const FILTERS: { value: SecurityResponseStatus | null; label: string }[] = [
  { value: null, label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'submitted', label: 'Awaiting approval' },
  { value: 'approved', label: 'Approved' },
  { value: 'completed', label: 'Executed' },
  { value: 'failed', label: 'Failed' },
];

export default async function SecurityResponsesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security responses" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/responses');
  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Security responses</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Proposed security responses are limited to platform security staff.
        </p>
      </div>
    );
  }

  const params = await searchParams;
  const statusFilter = FILTERS.some((entry) => entry.value === params.status)
    ? (params.status as SecurityResponseStatus)
    : null;

  const db = getDb();
  const [proposals, summary, recoveryTasks, csrfToken] = await Promise.all([
    listProposalQueue(db, { status: statusFilter, limit: 100 }),
    responseSummary(db),
    listOpenRecoveryTasks(db),
    getCsrfToken(),
  ]);

  const mayWrite = canWriteSecurity(viewer.context.actor);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform · Security</p>
        <h1 className="font-display text-3xl text-cream">Security responses</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          A response is proposed, approved by somebody else, and only then executed against one
          identified record. Approval is not execution: the target is read again immediately before
          anything runs, and a target that has changed stops the action instead of being acted on
          twice. No response may suspend an account, move money or change billing.
        </p>
        <p className="text-xs text-muted">
          Approval window {RESPONSE_POLICY.approvalWindowMinutes / 60} hours · up to{' '}
          {RESPONSE_POLICY.maxExecutionAttempts} execution attempts ·{' '}
          {RESPONSE_POLICY.claimTimeoutMinutes}-minute claim timeout
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryTile
          label="Awaiting approval"
          value={summary.counts.submitted ?? 0}
          detail="Independent approvers decide these"
        />
        <SummaryTile
          label="Approved, not executed"
          value={summary.counts.approved ?? 0}
          detail="Still has to be executed"
        />
        <SummaryTile
          label="Executed"
          value={summary.counts.completed ?? 0}
          detail={`${summary.overdueContainments} containment window(s) past due`}
        />
        <SummaryTile
          label="Needs a person"
          value={summary.openRecoveryTasks + summary.failed}
          detail={`${summary.openRecoveryTasks} recovery task(s), ${summary.failed} failed`}
        />
      </div>

      <nav aria-label="Proposal filters" className="flex flex-wrap gap-2 text-xs">
        {FILTERS.map((entry) => {
          const href = entry.value
            ? `/admin/security/responses?status=${entry.value}`
            : '/admin/security/responses';
          const active = statusFilter === entry.value;
          return (
            <Link
              key={entry.label}
              href={href}
              className={`rounded-sm border px-3 py-1.5 ${
                active
                  ? 'border-gold-600/70 bg-gold-500/10 text-gold-300'
                  : 'border-line text-muted-strong hover:text-cream'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              {entry.label}
            </Link>
          );
        })}
      </nav>

      <FormSection
        title="Proposals"
        description="Newest first. A proposal records intent; only an executed one has changed anything."
      >
        {proposals.length === 0 ? (
          <EmptyState
            title="No proposals in this view"
            description="A proposal starts on the finding that justifies it. Open a finding to see the targets it can address."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
                  <th className="py-2 pr-4 font-medium">Reference</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 pr-4 font-medium">Target</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Approvals</th>
                  <th className="py-2 font-medium">Window</th>
                </tr>
              </thead>
              <tbody>
                {proposals.map((row) => (
                  <tr key={row.id} className="border-b border-line/60 align-top">
                    <td className="py-3 pr-4">
                      <Link
                        href={`/admin/security/responses/${row.id}`}
                        className="font-mono text-xs text-gold-300 underline-offset-4 hover:underline"
                      >
                        {row.reference}
                      </Link>
                      <p className="mt-1 text-xs text-muted">{row.requesterEmail ?? 'unknown'}</p>
                    </td>
                    <td className="py-3 pr-4 text-cream">
                      {ACTION_LABELS[row.action]}
                      <p className="mt-1 text-xs text-muted">
                        {TARGET_TYPE_LABELS[row.targetType]}
                      </p>
                    </td>
                    <td className="py-3 pr-4 text-muted-strong">{row.targetLabel}</td>
                    <td className="py-3 pr-4">
                      <Badge variant={RESPONSE_STATUS_BADGE[row.status]}>
                        {RESPONSE_STATUS_LABELS[row.status]}
                      </Badge>
                    </td>
                    <td className="py-3 pr-4 text-xs text-muted">
                      {row.requiredApprovals} required
                    </td>
                    <td className="py-3 text-xs text-muted">
                      {row.status === 'completed' && row.containmentUntil
                        ? `Contained to ${formatTimestamp(row.containmentUntil)}`
                        : row.expiresAt
                          ? `Closes ${formatTimestamp(row.expiresAt)}`
                          : 'Not submitted'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      {recoveryTasks.length > 0 ? (
        <FormSection
          title="Recovery tasks"
          description="A containment ended without OLAJI lifting it, because the target was not in the state this response left it in. A person must decide."
        >
          <ul className="divide-y divide-line/60 text-sm">
            {recoveryTasks.map((task) => (
              <li key={task.id} className="py-3">
                <Link
                  href={`/admin/security/responses/${task.proposalId}`}
                  className="text-gold-300 underline-offset-4 hover:underline"
                >
                  Open the proposal
                </Link>
                <p className="mt-1 text-xs leading-relaxed text-muted">{task.reason}</p>
                <p className="mt-1 text-xs text-muted">
                  Opened {formatTimestamp(task.createdAt)} · {TARGET_TYPE_LABELS[task.targetType]}
                </p>
              </li>
            ))}
          </ul>
        </FormSection>
      ) : null}

      <FormSection
        title="Action catalogue"
        description="What OLAJI may propose, and what each action costs. Everything else is deliberately unavailable."
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
                <th className="py-2 pr-4 font-medium">Action</th>
                <th className="py-2 pr-4 font-medium">Target</th>
                <th className="py-2 pr-4 font-medium">Approval</th>
                <th className="py-2 pr-4 font-medium">Reversible</th>
                <th className="py-2 font-medium">Execution</th>
              </tr>
            </thead>
            <tbody>
              {RESPONSE_ACTIONS.map((definition) => (
                <tr key={definition.action} className="border-b border-line/60 align-top">
                  <td className="py-3 pr-4">
                    <p className="text-cream">{definition.label}</p>
                    <p className="mt-1 text-xs text-muted">{definition.summary}</p>
                  </td>
                  <td className="py-3 pr-4 text-xs text-muted">
                    {TARGET_TYPE_LABELS[definition.targetType]}
                  </td>
                  <td className="py-3 pr-4 text-xs text-muted">{describeApproval(definition)}</td>
                  <td className="py-3 pr-4 text-xs text-muted">
                    {definition.reversible ? describeContainment(definition) : 'No. Permanent.'}
                  </td>
                  <td className="py-3 text-xs text-muted">{describeExecution(definition)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Not available, and not planned as part of a security response: account suspension or
          banning, organisation deletion, membership changes, payment or billing changes, publishing
          or withdrawing opportunities, and deleting records. Those belong to their own authorised
          workflows.
        </p>
      </FormSection>

      {mayWrite ? (
        <FormSection
          title="Propose directly"
          description="For a target that is not offered on a finding page. The identifiers are validated on the server, and a proposal that fails validation creates nothing."
        >
          <DirectProposalForm
            csrfToken={csrfToken}
            actions={RESPONSE_ACTIONS.map((definition) => ({
              action: definition.action,
              label: definition.label,
              summary: definition.summary,
              requiredApprovals: definition.requiredApprovals,
            }))}
          />
        </FormSection>
      ) : (
        <p className="text-xs text-muted">
          Only platform security staff can propose a response. You can read this console and its
          history.
        </p>
      )}
    </div>
  );
}

function SummaryTile({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <div className="rounded-sm border border-line bg-ink-900/60 p-4">
      <p className="text-xs tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-2 font-display text-2xl text-cream">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </div>
  );
}
