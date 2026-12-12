import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ActionDecisionForm } from '@/components/admin/integration-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { scanUntrustedText } from '@/modules/integration/ai-guard';
import { getProposedAction } from '@/modules/integration/proposed-actions';
import { canonicalJson, payloadHash } from '@/modules/integration/proposed-actions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Proposed integration action' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ProposedActionPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Integrations" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/integrations');

  if (!canPlatform(viewer.context.user.platformRole, 'platform.integrations.manage')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <Link href="/admin/integrations" className="text-sm text-gold-300 hover:underline">
          Back to integrations
        </Link>
      </div>
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const db = getDb();
  const action = await getProposedAction(db, viewer.context.actor, id);
  if (!action) notFound();

  const csrfToken = await getCsrfToken();
  const recomputed = payloadHash(action.payload);
  const hashMatches = recomputed === action.payloadHash;
  const expired = action.expiresAt.getTime() <= new Date().getTime();
  const decidable = action.status === 'pending' && !expired && hashMatches;
  const justification = scanUntrustedText(action.justification);

  return (
    <div className="container-page max-w-3xl space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">
          <Link href="/admin/integrations" className="hover:underline">
            Integrations
          </Link>{' '}
          / proposed action
        </p>
        <h1 className="font-display text-3xl text-cream">{action.capability}</h1>
        <p className="text-sm text-muted">
          Status {action.status} · requested {action.requestedAt.toISOString()} · expires{' '}
          {action.expiresAt.toISOString()}
        </p>
      </header>

      <section className="space-y-2 rounded-sm border border-line p-4">
        <h2 className="font-display text-lg text-cream">What would change</h2>
        <p className="text-sm text-muted">
          {action.targetId ? (
            <>
              Target {action.targetType} <code>{action.targetId}</code>. Only a draft can be
              changed, and only the fields below.
            </>
          ) : (
            'This proposal would create a new draft. It would not be published or verified.'
          )}
        </p>
        <pre className="overflow-x-auto rounded-sm bg-ink-900 p-3 text-xs text-cream">
          {canonicalJson(action.payload)}
        </pre>
        <p className="text-xs text-muted">
          Payload hash <code>{action.payloadHash}</code>
        </p>
        {!hashMatches ? (
          <p className="rounded-sm border border-red-500/50 bg-red-500/10 p-2 text-xs text-red-200">
            The stored payload no longer matches the hash recorded when it was proposed. Approval is
            disabled and this action cannot execute.
          </p>
        ) : null}
      </section>

      <section className="space-y-2 rounded-sm border border-line p-4">
        <h2 className="font-display text-lg text-cream">Why it was proposed</h2>
        <p className="text-sm whitespace-pre-line text-cream">{action.justification}</p>
        {justification.suspicious ? (
          <p className="rounded-sm border border-amber-500/50 bg-amber-500/10 p-2 text-xs text-amber-200">
            This text contains instruction-shaped language ({justification.signals.join(', ')}). It
            was treated as data and had no effect. Read it critically before approving.
          </p>
        ) : null}
      </section>

      <section className="space-y-2 rounded-sm border border-line p-4">
        <h2 className="font-display text-lg text-cream">Decision</h2>
        {action.status === 'pending' && expired ? (
          <p className="text-sm text-muted">
            This action has expired and can no longer be applied.
          </p>
        ) : null}
        {action.status !== 'pending' ? (
          <p className="text-sm text-muted">
            Decided as <strong>{action.status}</strong>
            {action.decidedAt ? ` on ${action.decidedAt.toISOString()}` : ''}
            {action.failureReason ? ` (${action.failureReason})` : ''}.
          </p>
        ) : null}
        {action.decisionNote ? (
          <p className="text-sm text-muted">Note: {action.decisionNote}</p>
        ) : null}
        <ActionDecisionForm csrfToken={csrfToken} actionId={action.id} disabled={!decidable} />
        <p className="text-xs text-muted">
          Approving applies the change as you, through the normal opportunity service, which checks
          your live permissions again. A draft is never published by this action.
        </p>
      </section>
    </div>
  );
}
