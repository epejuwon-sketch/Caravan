import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { OpportunityForm } from '@/components/admin/opportunity-form';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listOpportunityFormOptions } from '@/modules/opportunities/admin-service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'New opportunity' };
export const dynamic = 'force-dynamic';

export default async function NewOpportunityPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Opportunity administration" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/opportunities/new');
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.opportunities.create')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Creating opportunities requires the platform administrator or owner role.
        </p>
        <Link
          href="/admin/opportunities"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to the queue
        </Link>
      </div>
    );
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();
  const options = await listOpportunityFormOptions(db);

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">New opportunity</h1>
        <p className="max-w-2xl text-sm text-muted">
          Record only what the provider published. The draft stays private until a reviewer approves
          it and the source is verified.
        </p>
      </header>

      <OpportunityForm
        csrfToken={csrfToken}
        options={{
          categories: options.categories,
          providers: options.providers,
          sources: options.sources,
          countries: options.countries,
          currencies: options.currencies,
        }}
      />
    </div>
  );
}
