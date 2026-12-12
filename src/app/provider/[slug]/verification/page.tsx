import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { FormSection } from '@/components/ui/field';
import { ProviderVerificationForm } from '@/components/provider/forms';
import { ProviderNav, VerificationBadge } from '@/components/provider/provider-nav';
import { loadProviderVerification } from '@/modules/provider/verification';
import { loadProviderClaimPage } from '@/modules/provider/claim';

export const metadata: Metadata = { title: 'Provider verification' };
export const dynamic = 'force-dynamic';

const ACTION_LABELS: Record<string, string> = {
  submitted: 'Claim submitted',
  approved: 'Approved by platform staff',
  rejected: 'Rejected by platform staff',
  suspended: 'Suspended',
  reinstated: 'Reinstated',
  revoked: 'Revoked',
  expired: 'Expired',
};

export default async function ProviderVerificationPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await loadProviderClaimPage(slug);
  if (access.kind === 'unconfigured')
    return <ConfigurationNotice feature="Provider verification" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/verification`);
  if (access.kind === 'not_found') notFound();

  const view = await loadProviderVerification(access.db, {
    actor: access.actor,
    organisationId: access.organisation.id,
  });

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">Verification</h1>
          <VerificationBadge status={view.account?.status ?? 'unverified'} />
        </div>
        <p className="max-w-2xl text-sm text-muted">
          Verification confirms that this organisation is a real funding provider. Platform staff
          decide it, and only a platform administrator can approve, suspend or revoke it. A verified
          provider still cannot publish a programme without staff source verification.
        </p>
        <ProviderNav slug={slug} role={access.role} current="verification" />
      </header>

      {view.account ? (
        <FormSection
          title="Current claim"
          description="What staff can see about this claim. The platform-only review note is not shown here."
        >
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Status</dt>
              <dd className="text-cream">{view.account.status.replace(/_/g, ' ')}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Submitted</dt>
              <dd className="text-cream">
                {view.account.submittedAt?.toISOString().slice(0, 10) ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Last approved</dt>
              <dd className="text-cream">
                {view.account.lastVerifiedAt?.toISOString().slice(0, 10) ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Expires</dt>
              <dd className="text-cream">
                {view.account.expiresAt?.toISOString().slice(0, 10) ?? '—'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted">Evidence reference</dt>
              <dd className="text-cream">{view.account.evidenceReference ?? '—'}</dd>
            </div>
          </dl>
        </FormSection>
      ) : null}

      <FormSection
        title={view.account ? 'Update the claim' : 'Claim this provider account'}
        description="Submitting again sends the claim back to platform staff. Editing identity details on a verified account requires re-verification."
      >
        <ProviderVerificationForm
          csrfToken={access.csrfToken}
          organisationId={access.organisation.id}
          slug={slug}
          defaultWebsite={view.organisationWebsiteUrl}
          defaultDescription={view.organisationDescription}
          disabled={!view.canSubmit}
        />
      </FormSection>

      <FormSection title="History" description="Every claim and platform decision, newest first.">
        {view.events.length === 0 ? (
          <p className="text-sm text-muted">No verification activity yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {view.events.map((event) => (
              <li key={event.id} className="space-y-1 py-3">
                <p className="text-cream">
                  {ACTION_LABELS[event.action] ?? event.action}{' '}
                  <span className="text-xs text-muted">
                    {event.statusFrom ? `${event.statusFrom} → ` : ''}
                    {event.statusTo}
                  </span>
                </p>
                <p className="text-xs text-muted">
                  {event.createdAt.toISOString().replace('T', ' ').slice(0, 16)} UTC
                  {event.actorName ? ` · ${event.actorName}` : ' · system'}
                </p>
                {event.note ? <p className="text-sm text-muted">{event.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </FormSection>
    </div>
  );
}
