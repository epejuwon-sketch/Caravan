import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { OpportunityForm } from '@/components/admin/opportunity-form';
import { FormSection } from '@/components/ui/field';
import { ProviderNav } from '@/components/provider/provider-nav';
import { createProviderProgrammeAction } from '@/app/actions/provider-actions';
import { canOrganisation } from '@/modules/identity/permissions';
import { listOpportunityFormOptions } from '@/modules/opportunities/admin-service';
import { listProviderSources } from '@/modules/provider/programmes';
import { loadProviderPage } from '@/modules/provider/page-access';

export const metadata: Metadata = { title: 'New programme' };
export const dynamic = 'force-dynamic';

export default async function NewProviderProgrammePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await loadProviderPage(slug, 'provider.programmes.manage');
  if (access.kind === 'unconfigured') return <ConfigurationNotice feature="Provider programmes" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/programmes/new`);
  if (access.kind === 'not_found') notFound();

  if (!canOrganisation(access.context.role, 'provider.programmes.manage')) notFound();

  const options = await listOpportunityFormOptions(access.db);
  const sources = await listProviderSources(access.db, access.context.provider.id);

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <h1 className="font-display text-3xl text-cream">New programme</h1>
        <p className="max-w-2xl text-sm text-muted">
          Record only what this provider publishes. The draft is private; staff verify the source
          and publish the programme after review.
        </p>
        <ProviderNav slug={slug} role={access.context.role} current="programmes" />
      </header>

      <FormSection
        title="Programme details"
        description="Leave anything unstated blank rather than guessing. Amounts need a currency."
      >
        <OpportunityForm
          csrfToken={access.csrfToken}
          providerMode
          organisationSlug={slug}
          actions={{
            create: createProviderProgrammeAction,
            update: createProviderProgrammeAction,
          }}
          options={{
            categories: options.categories,
            providers: [{ id: access.context.provider.id, name: access.context.provider.name }],
            sources: sources.map((source) => ({ id: source.id, name: source.name })),
            countries: options.countries,
            currencies: options.currencies,
          }}
        />
      </FormSection>
    </div>
  );
}
