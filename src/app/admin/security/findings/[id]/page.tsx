import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  FindingOutcomeForm,
  FindingReviewForm,
  OpenCaseForm,
} from '@/components/admin/security-forms';
import { RelatedFindingsList } from '@/components/admin/security-intelligence';
import { CreateProposalForm } from '@/components/admin/security-responses';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import type { RiskLevel } from '@/server/db/schema/enums';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import { findResponseAction } from '@/modules/olaji/response/catalogue';
import { listResponseCandidates } from '@/modules/olaji/response/queue';
import {
  alertStateLabel,
  categoryLabel,
  eventTypeLabel,
  levelLabel,
  reviewStatusLabel,
  trustLabel,
} from '@/modules/olaji/labels';
import { alertForFinding } from '@/modules/olaji/alert-workflow';
import { findRelatedFindings } from '@/modules/olaji/coordination';
import { getFinding, listFindingReviewHistory } from '@/modules/olaji/risk';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security finding' };
export const dynamic = 'force-dynamic';

const LEVEL_BADGE: Record<RiskLevel, BadgeVariant> = {
  informational: 'muted',
  low: 'muted',
  medium: 'warning',
  high: 'danger',
  critical: 'danger',
};

export default async function FindingPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Security findings" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security');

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

  const { id } = await params;
  const db = getDb();
  const [detail, csrfToken, alert] = await Promise.all([
    getFinding(db, id),
    getCsrfToken(),
    alertForFinding(db, id),
  ]);
  if (!detail) notFound();

  const { finding, evidence, caseReference } = detail;
  const [history, related, candidates] = await Promise.all([
    listFindingReviewHistory(db, finding.id),
    findRelatedFindings(db, { findingId: finding.id }),
    listResponseCandidates(db, finding.id),
  ]);

  const mayRespond = canWriteSecurity(viewer.context.actor);

  // Only targets that belong to this finding's own subject are offered. A
  // response that addressed an unrelated account would need a different finding
  // to justify it.
  const responseTargets: {
    targetId: string;
    targetLabel: string;
    targetType: string;
    actions: { action: string; label: string; summary: string; requiredApprovals: number }[];
  }[] = [];

  const definition = (action: string) => findResponseAction(action);
  const offer = (action: string) => {
    const found = definition(action);
    if (!found) return [];
    return [
      {
        action: found.action,
        label: found.label,
        summary: found.summary,
        requiredApprovals: found.requiredApprovals,
      },
    ];
  };

  for (const session of candidates?.sessions ?? []) {
    responseTargets.push({
      targetId: session.id,
      targetLabel: `Session opened ${session.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      targetType: 'session',
      actions: offer('session_revoke'),
    });
  }

  if (candidates?.account) {
    responseTargets.push({
      targetId: candidates.account.id,
      targetLabel: `Every session of ${candidates.account.email}`,
      targetType: 'user_sessions',
      actions: offer('session_revoke_all'),
    });
  }

  for (const token of candidates?.tokens ?? []) {
    responseTargets.push({
      targetId: token.id,
      targetLabel: `Token “${token.name}” (${token.prefix}…)`,
      targetType: 'integration_token',
      actions: offer('integration_token_revoke'),
    });
  }

  if (candidates?.principal) {
    responseTargets.push({
      targetId: candidates.principal.id,
      targetLabel: `Integration principal “${candidates.principal.slug}” (${candidates.principal.status})`,
      targetType: 'integration_principal',
      actions: offer('integration_principal_suspend'),
    });
  }

  return (
    <div className="container-page space-y-8 py-10">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/admin/security" className="text-gold-300 underline-offset-4 hover:underline">
          Security intelligence
        </Link>
        <span aria-hidden="true"> / </span>
        <span>Finding</span>
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={LEVEL_BADGE[finding.level]}>{levelLabel(finding.level)}</Badge>
          <Badge>{reviewStatusLabel(finding.reviewStatus)}</Badge>
        </div>
        <h1 className="font-display text-3xl text-cream">
          {eventTypeLabel(finding.signalType.replace(/_/g, '.'))}
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-strong">{finding.explanation}</p>
      </header>

      <FormSection title="How this was reached">
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-muted">Severity</dt>
            <dd className="mt-1 text-cream">{finding.severity} of 5</dd>
            <dd className="mt-1 text-xs text-muted">Potential impact if the behaviour is real.</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Confidence</dt>
            <dd className="mt-1 text-cream">{finding.confidence}%</dd>
            <dd className="mt-1 text-xs text-muted">How sure the rule is about the observation.</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Policy</dt>
            <dd className="mt-1 break-words text-cream">
              {finding.policyKey} v{finding.policyVersion}
            </dd>
            <dd className="mt-1 text-xs text-muted">
              Evaluated {finding.evaluatedAt.toISOString().replace('T', ' ').slice(0, 16)} UTC.
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Evidence</dt>
            <dd className="mt-1 text-cream">{evidence.length} record(s)</dd>
            <dd className="mt-1 text-xs text-muted">
              Each one is listed below and can be checked against the audit trail.
            </dd>
          </div>
        </dl>
        <p className="mt-4 rounded-sm border border-line bg-ink-800 px-4 py-3 text-xs leading-relaxed text-muted">
          OLAJI reached this finding deterministically: a policy threshold was crossed by recorded
          events. It has not changed anyone&apos;s access, notified the subject, or concluded that
          anything improper happened.
        </p>
      </FormSection>

      <FormSection
        title="Evidence"
        description="The events this finding rests on, newest first. Metadata is shown as recorded, with sensitive values already redacted at intake."
      >
        {evidence.length === 0 ? (
          <p className="text-sm text-muted">
            The events behind this finding have passed their retention date and were deleted. The
            finding and its explanation remain.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[38rem] text-sm">
              <caption className="sr-only">Events that support this finding</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Occurred
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Event
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Trust
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Metadata
                  </th>
                </tr>
              </thead>
              <tbody>
                {evidence.map((row) => (
                  <tr key={row.eventId} className="border-b border-line/60 align-top">
                    <td className="py-2 text-xs whitespace-nowrap text-muted">
                      {row.occurredAt.toISOString().replace('T', ' ').slice(0, 16)}
                    </td>
                    <td className="py-2 text-muted-strong">
                      {eventTypeLabel(row.type)}
                      <span className="block text-xs text-muted">
                        {categoryLabel(row.category)}
                      </span>
                    </td>
                    <td className="py-2 text-xs text-muted">{trustLabel(row.trust)}</td>
                    <td className="py-2">
                      <code className="block max-w-[22rem] overflow-x-auto text-xs text-muted-strong">
                        {Object.keys(row.metadata).length > 0
                          ? JSON.stringify(row.metadata)
                          : 'No metadata recorded'}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      <FormSection
        title="Outcome"
        description="Record the conclusion this finding supports. The outcome sets the review state, so the two can never disagree, and it is counted per rule in the security report."
      >
        <FindingOutcomeForm
          csrfToken={csrfToken}
          findingId={finding.id}
          currentOutcome={finding.reviewOutcome}
          closed={finding.reviewStatus === 'confirmed' || finding.reviewStatus === 'dismissed'}
        />
      </FormSection>

      <FormSection
        title="Review"
        description="Record what you checked and what you concluded. This is the only way a finding leaves the review queue."
      >
        <FindingReviewForm
          csrfToken={csrfToken}
          findingId={finding.id}
          currentStatus={finding.reviewStatus}
        />
      </FormSection>

      <FormSection
        title="Related findings"
        description="Other findings that share an organisation, an integration client or an account with this one in the last 30 days. Shared references only; a relationship is never inferred."
      >
        <RelatedFindingsList related={related} />
      </FormSection>

      <FormSection
        title="Review history"
        description="Read from the audit trail: who reviewed this finding, when, and what they decided. Nothing here can be edited."
      >
        {history.length === 0 ? (
          <p className="text-sm text-muted">
            No review decision has been recorded yet. OLAJI raised this finding; a person has not
            examined it.
          </p>
        ) : (
          <ul className="space-y-3">
            {history.map((entry, index) => (
              <li
                key={`${entry.action}-${entry.createdAt.toISOString()}-${index}`}
                className="border-l border-line pl-4"
              >
                <p className="text-xs text-muted">
                  {entry.createdAt.toISOString().replace('T', ' ').slice(0, 16)} UTC ·{' '}
                  {entry.actorEmail ?? 'System'}
                </p>
                <p className="mt-1 text-sm text-cream">{entry.action}</p>
                {Object.keys(entry.metadata).length > 0 ? (
                  <code className="mt-1 block max-w-full overflow-x-auto text-xs text-muted">
                    {JSON.stringify(entry.metadata)}
                  </code>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Operational alert"
        description="An alert is how this finding reaches staff. It carries its own lifecycle and does not change the finding."
      >
        {alert ? (
          <p className="text-sm text-muted-strong">
            Alert{' '}
            <Link
              href={`/admin/security/alerts/${alert.id}`}
              className="font-mono text-gold-300 underline-offset-4 hover:underline"
            >
              {alert.reference}
            </Link>{' '}
            · {alertStateLabel(alert.state)}. Delivery, acknowledgement and escalation are recorded
            there.
          </p>
        ) : (
          <p className="text-sm text-muted">
            No alert has been raised for this finding. Findings created by the evaluator raise one
            in the same transaction; a finding from an earlier milestone may have none.
          </p>
        )}
      </FormSection>

      <FormSection
        title="Investigation case"
        description="Gather this finding with others under one enquiry. Opening a case records that a person is looking; it does not restrict the subject."
      >
        {finding.caseId ? (
          <p className="text-sm text-muted-strong">
            This finding is part of case{' '}
            <Link
              href={`/admin/security/cases/${finding.caseId}`}
              className="font-mono text-gold-300 underline-offset-4 hover:underline"
            >
              {caseReference ?? 'open the case'}
            </Link>
            . Status and notes live on the case.
          </p>
        ) : (
          <OpenCaseForm
            csrfToken={csrfToken}
            findingId={finding.id}
            suggestedTitle={`Review: ${eventTypeLabel(finding.signalType.replace(/_/g, '.'))}`}
          />
        )}
      </FormSection>

      <FormSection
        title="Security response"
        description="Contain access this finding points at. A draft is inert: it changes nothing until somebody else approves it and it is executed."
      >
        <p className="mb-4 text-xs leading-relaxed text-muted">
          Offered here are only the targets that belong to this finding&apos;s own subject. Every
          proposal is reviewed by an approver who did not write it, and the target is read again
          immediately before anything runs.
        </p>
        {!mayRespond ? (
          <p className="text-sm text-muted">
            Proposing a response is limited to platform security staff.
          </p>
        ) : responseTargets.length === 0 ? (
          <p className="text-sm text-muted">
            This finding has no account or integration attached, so there is no access to contain.
            If the behaviour needs a different response, record it on the case.
          </p>
        ) : (
          <div className="space-y-4">
            {responseTargets.map((target) => (
              <div
                key={`${target.targetType}-${target.targetId}`}
                className="rounded-sm border border-line bg-ink-900/60 p-4"
              >
                <CreateProposalForm
                  csrfToken={csrfToken}
                  findingId={finding.id}
                  targetId={target.targetId}
                  targetLabel={target.targetLabel}
                  targetType={target.targetType}
                  actions={target.actions}
                  caseId={finding.caseId}
                  alertId={alert?.id ?? null}
                />
              </div>
            ))}
          </div>
        )}
      </FormSection>
    </div>
  );
}
