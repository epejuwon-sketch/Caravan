import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { ProviderVerificationDecisionForm } from '@/components/admin/provider-verification';
import { VerificationBadge } from '@/components/provider/provider-nav';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listVerificationQueue } from '@/modules/provider/verification';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Provider verification' };
export const dynamic = 'force-dynamic';

type DecisionKey = 'approve' | 'reject' | 'suspend' | 'reinstate' | 'revoke';

/** Which decisions make sense from each stored status. */
const ALLOWED: Record<string, DecisionKey[]> = {
  pending_review: ['approve', 'reject'],
  verified: ['suspend', 'revoke'],
  suspended: ['reinstate', 'revoke'],
  expired: ['approve', 'reject'],
};

export default async function AdminProvidersPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Provider verification" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/providers');

  if (!canPlatform(viewer.context.user.platformRole, 'platform.providers.verify')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Provider verification needs the platform administrator or owner role.
        </p>
        <Link
          href="/admin/opportunities"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to administration
        </Link>
      </div>
    );
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();
  const queue = await listVerificationQueue(db, viewer.context.actor);
  const pending = queue.filter((row) => row.status === 'pending_review');
  const others = queue.filter((row) => row.status !== 'pending_review');

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Provider verification</h1>
        <p className="max-w-2xl text-sm text-muted">
          Approving here confirms that the organisation is a funding provider. It does not publish
          any programme; each programme still needs source verification before publication.
        </p>
      </header>

      <section className="space-y-4">
        <h2 className="font-display text-xl text-cream">Awaiting a decision</h2>
        {pending.length === 0 ? (
          <EmptyState
            title="No claim waiting"
            description="A provider claim appears here when an organisation submits verification evidence."
          />
        ) : (
          <ul className="space-y-4">
            {pending.map((row) => (
              <li key={row.accountId} className="rounded-xl border border-line bg-white/[0.02] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-display text-lg text-cream">{row.organisationName}</p>
                    <p className="text-xs text-muted">
                      Listed as {row.providerName} · {row.providerType.replace(/_/g, ' ')}
                      {row.countryCode ? ` · ${row.countryCode}` : ''}
                    </p>
                  </div>
                  <VerificationBadge status={row.status} />
                </div>
                <dl className="mt-3 space-y-1 text-sm">
                  <div className="flex gap-2">
                    <dt className="text-muted">Evidence:</dt>
                    <dd className="text-cream">{row.evidenceReference ?? '—'}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted">Website:</dt>
                    <dd className="break-all text-cream">{row.websiteUrl ?? '—'}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted">Submitted:</dt>
                    <dd className="text-cream">
                      {row.submittedAt?.toISOString().replace('T', ' ').slice(0, 16) ?? '—'}
                    </dd>
                  </div>
                </dl>
                <div className="mt-4">
                  <ProviderVerificationDecisionForm
                    csrfToken={csrfToken}
                    accountId={row.accountId}
                    allowed={ALLOWED[row.status] ?? []}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {others.length > 0 ? (
        <section className="space-y-4">
          <h2 className="font-display text-xl text-cream">Decided accounts</h2>
          <ul className="space-y-4">
            {others.map((row) => (
              <li key={row.accountId} className="rounded-xl border border-line bg-white/[0.02] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-display text-lg text-cream">{row.organisationName}</p>
                    <p className="text-xs text-muted">
                      {row.providerName}
                      {row.countryCode ? ` · ${row.countryCode}` : ''}
                    </p>
                  </div>
                  <VerificationBadge status={row.status} />
                </div>
                <div className="mt-4">
                  <ProviderVerificationDecisionForm
                    csrfToken={csrfToken}
                    accountId={row.accountId}
                    allowed={ALLOWED[row.status] ?? []}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
