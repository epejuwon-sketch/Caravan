import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { UpdateOrganisationForm } from '@/components/organisations/organisation-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { listCountryOptions } from '@/modules/organisations/reference';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation settings' };
export const dynamic = 'force-dynamic';

export default async function OrganisationSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation settings" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/settings`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug, 'org.update');
  if (!organisation) {
    notFound();
  }

  const [countries, csrfToken] = await Promise.all([listCountryOptions(db), getCsrfToken()]);

  return (
    <div className="container-page max-w-2xl space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">{organisation.name}</p>
        <h1 className="font-display text-3xl text-cream">Organisation settings</h1>
        <p className="text-sm text-muted">
          <Link
            href={`/organisations/${organisation.slug}`}
            className="text-gold-300 underline-offset-4 hover:underline"
          >
            Back to the organisation
          </Link>
        </p>
      </header>

      <div className="rounded-sm border border-line bg-ink-900/60 p-6">
        <UpdateOrganisationForm
          csrfToken={csrfToken}
          countries={countries}
          organisation={{
            id: organisation.id,
            slug: organisation.slug,
            name: organisation.name,
            type: organisation.type,
            countryCode: organisation.countryCode,
            description: organisation.description,
            websiteUrl: organisation.websiteUrl,
            registrationNumber: organisation.registrationNumber,
          }}
        />
      </div>
    </div>
  );
}
