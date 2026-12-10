import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { loadViewer } from '@/modules/identity/current-user';
import { listOrganisationsForActor } from '@/modules/organisations/service';
import { organisationRoleLabel, organisationTypeLabel } from '@/modules/organisations/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisations' };
export const dynamic = 'force-dynamic';

export default async function OrganisationsPage({
  searchParams,
}: {
  searchParams: Promise<{ left?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisations" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/organisations');
  }

  const params = await searchParams;
  const organisations = await listOrganisationsForActor(getDb(), viewer.context.actor);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="eyebrow">Organisation administration</p>
          <h1 className="font-display text-3xl text-cream">Your organisations</h1>
          <p className="text-sm text-muted">
            Teams share a profile, members and application oversight. Access is checked per
            organisation.
          </p>
        </div>
        <ButtonLink href="/organisations/new">Create organisation</ButtonLink>
      </header>

      {params.left ? (
        <p
          role="status"
          className="rounded-sm border border-line bg-ink-900/70 px-4 py-3 text-sm text-muted-strong"
        >
          You left the organisation.
        </p>
      ) : null}

      {organisations.length === 0 ? (
        <div className="rounded-sm border border-line bg-ink-900/60 p-8">
          <h2 className="font-display text-xl text-cream">No organisations yet</h2>
          <p className="mt-2 max-w-xl text-sm text-muted">
            Create an organisation to invite colleagues, manage members and keep funding work in one
            place. You become its owner.
          </p>
          <div className="mt-5">
            <ButtonLink href="/organisations/new">Create your first organisation</ButtonLink>
          </div>
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {organisations.map((organisation) => (
            <li key={organisation.id} className="rounded-sm border border-line bg-ink-900/60 p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Link
                    href={`/organisations/${organisation.slug}`}
                    className="font-display text-lg text-cream hover:text-gold-300"
                  >
                    {organisation.name}
                  </Link>
                  <p className="mt-1 text-xs text-muted">
                    {organisationTypeLabel(organisation.type)} · {organisation.countryCode} ·{' '}
                    {organisation.memberCount} member{organisation.memberCount === 1 ? '' : 's'}
                  </p>
                </div>
                <Badge variant={organisation.role === 'owner' ? 'gold' : 'muted'}>
                  {organisationRoleLabel(organisation.role)}
                </Badge>
              </div>
              <div className="mt-4">
                <ButtonLink href={`/organisations/${organisation.slug}`} variant="secondary">
                  Open
                </ButtonLink>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
