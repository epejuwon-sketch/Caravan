import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { Field, FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listOrganisationDirectory } from '@/modules/admin/oversight';
import { organisationTypeLabel } from '@/modules/organisations/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation directory' };
export const dynamic = 'force-dynamic';

export default async function AdminOrganisationsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Platform administration" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/organisations');
  }

  if (!canPlatform(viewer.context.user.platformRole, 'platform.organisations.read')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Organisation oversight is limited to platform owners and administrators.
        </p>
        <p className="text-sm text-muted">
          <Link href="/account" className="text-gold-300 underline-offset-4 hover:underline">
            Back to your account
          </Link>
        </p>
      </div>
    );
  }

  const { q } = await searchParams;
  const db = getDb();
  const organisations = await listOrganisationDirectory(db, {
    actor: viewer.context.actor,
    query: q ?? null,
  });

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Organisation directory</h1>
        <p className="max-w-2xl text-sm text-muted">
          Read-only oversight. Opening an organisation records an audit event. Application documents
          are not available to platform administrators.
        </p>
      </header>

      <form method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Field label="Search by name" name="q" defaultValue={q ?? ''} />
        </div>
        <button
          type="submit"
          className="rounded-sm bg-gold-500 px-4 py-2.5 text-sm font-semibold text-ink-950 hover:bg-gold-400"
        >
          Search
        </button>
      </form>

      {organisations.length === 0 ? (
        <EmptyState
          title="No organisations found"
          description={q ? 'Try a different name.' : 'No organisation has been created yet.'}
        />
      ) : (
        <FormSection title="Organisations" description={`${organisations.length} shown.`}>
          <ul className="divide-y divide-line">
            {organisations.map((organisation) => (
              <li
                key={organisation.id}
                className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    href={`/admin/organisations/${organisation.slug}`}
                    className="text-cream hover:text-gold-200"
                  >
                    {organisation.name}
                  </Link>
                  <p className="text-xs text-muted">
                    {organisationTypeLabel(organisation.type)} · {organisation.countryCode} ·{' '}
                    {organisation.memberCount} member(s) · {organisation.applicationCount}{' '}
                    application(s)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {organisation.verifiedAt ? (
                    <Badge variant="positive">Verified</Badge>
                  ) : (
                    <Badge variant="muted">Not verified</Badge>
                  )}
                  {organisation.openReviewCount > 0 ? (
                    <Badge variant="gold">{organisation.openReviewCount} open review(s)</Badge>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </FormSection>
      )}

      <div className="flex flex-wrap gap-3">
        <ButtonLink href="/admin/reviews" variant="secondary">
          Review monitoring
        </ButtonLink>
        <ButtonLink href="/admin/opportunities" variant="secondary">
          Opportunity review queue
        </ButtonLink>
      </div>
    </div>
  );
}
