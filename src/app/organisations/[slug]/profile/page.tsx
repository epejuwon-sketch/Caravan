import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ProfileCompleteness } from '@/components/profile/profile-completeness';
import { ProfileForm } from '@/components/profile/profile-form';
import { ButtonLink } from '@/components/ui/button-link';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canOrganisation } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { loadProfile } from '@/modules/profiles/service';
import { loadProfileReference } from '@/modules/profiles/reference';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} · Applicant profile` };
}

export default async function OrganisationProfilePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation profiles" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/profile`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) {
    notFound();
  }

  const [profile, reference, csrfToken] = await Promise.all([
    loadProfile(db, viewer.context.actor, organisation.id),
    loadProfileReference(db),
    getCsrfToken(),
  ]);

  const canEdit = canOrganisation(organisation.role, 'org.update');

  return (
    <div className="container-page space-y-8 py-12">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/organisations" className="hover:text-gold-300">
          Organisations
        </Link>{' '}
        /{' '}
        <Link href={`/organisations/${organisation.slug}`} className="hover:text-gold-300">
          {organisation.name}
        </Link>{' '}
        / <span>Applicant profile</span>
      </nav>

      <header className="space-y-2">
        <p className="eyebrow">Organisation matching</p>
        <h1 className="font-display text-3xl text-cream">
          {organisation.name} · applicant profile
        </h1>
        <p className="max-w-2xl text-sm text-muted">
          This profile describes the organisation when it applies for funding. Every active member
          can read it; only owners and admins can change it. It is never visible to other
          organisations or to funding providers.
        </p>
      </header>

      <ProfileCompleteness profile={profile} />

      {canEdit ? (
        <ProfileForm
          csrfToken={csrfToken}
          profile={profile}
          organisationId={organisation.id}
          countries={reference.countries}
          regions={reference.regions}
          currencies={reference.currencies}
        />
      ) : (
        <div className="rounded-sm border border-line bg-ink-900/60 p-6">
          <h2 className="font-display text-lg text-cream">Read only</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Your role in this organisation cannot change its applicant profile. An owner or admin
            can edit it.
          </p>
          <div className="mt-4">
            <ButtonLink href={`/organisations/${organisation.slug}`} variant="secondary">
              Back to organisation
            </ButtonLink>
          </div>
        </div>
      )}
    </div>
  );
}
