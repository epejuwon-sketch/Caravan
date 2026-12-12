import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { SourceForm } from '@/components/admin/source-form';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listOpportunityFormOptions } from '@/modules/opportunities/admin-service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Add a source' };
export const dynamic = 'force-dynamic';

export default async function NewSourcePage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Source registry" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/sources/new');
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.sources.manage')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Adding a source requires the platform reviewer, administrator or owner role.
        </p>
        <Link
          href="/admin/sources"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to sources
        </Link>
      </div>
    );
  }

  const db = getDb();
  const [csrfToken, options] = await Promise.all([getCsrfToken(), listOpportunityFormOptions(db)]);

  return (
    <div className="container-page max-w-3xl space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Add a source</h1>
        <p className="text-sm text-muted">
          Register the page, feed or portal CARAVAN may read. A source is not official until it has
          been verified by a reviewer.
        </p>
      </header>

      <SourceForm
        csrfToken={csrfToken}
        providers={options.providers}
        countries={options.countries}
        defaultCountryCode="NG"
      />
    </div>
  );
}
