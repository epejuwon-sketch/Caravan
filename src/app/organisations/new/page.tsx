import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { CreateOrganisationForm } from '@/components/organisations/organisation-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { listCountryOptions } from '@/modules/organisations/reference';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Create an organisation' };
export const dynamic = 'force-dynamic';

export default async function NewOrganisationPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation creation" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/organisations/new');
  }

  const db = getDb();
  const [countries, csrfToken] = await Promise.all([listCountryOptions(db), getCsrfToken()]);

  return (
    <div className="container-page max-w-2xl space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Organisations</p>
        <h1 className="font-display text-3xl text-cream">Create an organisation</h1>
        <p className="text-sm text-muted">
          <Link href="/organisations" className="text-gold-300 underline-offset-4 hover:underline">
            Back to organisations
          </Link>
        </p>
      </header>

      {countries.length === 0 ? (
        <p
          role="alert"
          className="rounded-sm border border-amber-700/60 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          Reference data (countries) has not been loaded in this environment. Run{' '}
          <code className="text-gold-300">npm run db:seed</code> before creating organisations.
        </p>
      ) : (
        <div className="rounded-sm border border-line bg-ink-900/60 p-6">
          <CreateOrganisationForm csrfToken={csrfToken} countries={countries} />
        </div>
      )}
    </div>
  );
}
