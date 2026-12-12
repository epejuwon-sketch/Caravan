import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { VerificationBadge } from '@/components/provider/provider-nav';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { listProviderAccountsForActor } from '@/modules/provider/access';
import { listClaimableOrganisations } from '@/modules/provider/access';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Provider portal' };
export const dynamic = 'force-dynamic';

export default async function ProviderIndexPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Provider portal" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/provider');
  }

  const db = getDb();
  const [accounts, claimable] = await Promise.all([
    listProviderAccountsForActor(db, viewer.context.actor),
    listClaimableOrganisations(db, viewer.context.actor),
  ]);

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Provider portal</p>
        <h1 className="font-display text-3xl text-cream">Funding provider accounts</h1>
        <p className="max-w-2xl text-sm text-muted">
          A provider account lets an organisation manage its own programmes and receive applications
          through CARAVAN. Verification is decided by platform staff, and every programme is still
          reviewed before it is published.
        </p>
      </header>

      {claimable.length > 0 ? (
        <FormSection
          title="Claim a provider account"
          description="These organisations may fund others but have not claimed a provider account yet. Platform staff verify every claim before programmes can be submitted."
        >
          <ul className="space-y-3">
            {claimable.map((organisation) => (
              <li
                key={organisation.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line p-4"
              >
                <div>
                  <p className="text-cream">{organisation.name}</p>
                  <p className="text-xs text-muted">
                    {organisation.type.replace(/_/g, ' ')} · not yet a provider
                  </p>
                </div>
                <Link
                  href={`/provider/${organisation.slug}/verification`}
                  className="text-sm text-gold-300 underline-offset-4 hover:underline"
                >
                  Claim verification
                </Link>
              </li>
            ))}
          </ul>
        </FormSection>
      ) : null}

      {accounts.length === 0 ? (
        <EmptyState
          title="No provider account yet"
          description="An organisation owner or administrator can claim provider verification for a funding organisation. Nothing is published until the claim is verified and a programme is approved."
          action={<ButtonLink href="/organisations">Open your organisations</ButtonLink>}
        />
      ) : (
        <ul className="space-y-3">
          {accounts.map((account) => (
            <li
              key={account.organisationId}
              className="rounded-xl border border-line bg-white/[0.02] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <Link
                    href={`/provider/${account.organisationSlug}`}
                    className="font-display text-lg text-cream hover:text-gold-300"
                  >
                    {account.organisationName}
                  </Link>
                  <p className="text-xs text-muted">
                    Listed as {account.providerName} · {account.role}
                  </p>
                </div>
                <VerificationBadge status={account.status} />
              </div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted">Programmes</dt>
                  <dd className="text-cream">{account.programmeCount}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Applications received</dt>
                  <dd className="text-cream">{account.applicationCount}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Verification</dt>
                  <dd className="text-cream">
                    {account.verifiedAt
                      ? `Last approved ${account.verifiedAt.toISOString().slice(0, 10)}`
                      : 'Not yet approved'}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
