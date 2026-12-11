import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { ProviderNav, programmeStatusLabel } from '@/components/provider/provider-nav';
import { canOrganisation } from '@/modules/identity/permissions';
import { listProviderProgrammes } from '@/modules/provider/programmes';
import { loadProviderPage } from '@/modules/provider/page-access';

export const metadata: Metadata = { title: 'Provider programmes' };
export const dynamic = 'force-dynamic';

export default async function ProviderProgrammesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await loadProviderPage(slug);
  if (access.kind === 'unconfigured') return <ConfigurationNotice feature="Provider programmes" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/programmes`);
  if (access.kind === 'not_found') notFound();

  const programmes = await listProviderProgrammes(access.db, {
    actor: access.actor,
    organisationSlug: slug,
  });
  const canManage = canOrganisation(access.context.role, 'provider.programmes.manage');

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <h1 className="font-display text-3xl text-cream">Programmes</h1>
        <p className="max-w-2xl text-sm text-muted">
          These are the funding programmes this provider manages in CARAVAN. Nothing here is public
          until platform staff verify the source and publish it.
        </p>
        <ProviderNav slug={slug} role={access.context.role} current="programmes" />
      </header>

      {canManage ? (
        <div>
          <ButtonLink href={`/provider/${slug}/programmes/new`}>New programme</ButtonLink>
        </div>
      ) : null}

      {programmes.length === 0 ? (
        <EmptyState
          title="No programme yet"
          description="A programme starts as a draft you control. Submit it for review when the details and eligibility are complete."
        />
      ) : (
        <ul className="space-y-3">
          {programmes.map((programme) => (
            <li key={programme.id} className="rounded-xl border border-line bg-white/[0.02] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Link
                    href={`/provider/${slug}/programmes/${programme.id}`}
                    className="font-display text-lg text-cream hover:text-gold-300"
                  >
                    {programme.title}
                  </Link>
                  <p className="text-xs text-muted">
                    {programme.fundingType.replace(/_/g, ' ')} · updated{' '}
                    {programme.updatedAt.toISOString().slice(0, 10)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{programmeStatusLabel(programme.publicationStatus)}</Badge>
                  {programme.publicationStatus === 'published' ? (
                    <Link
                      href={`/opportunities/${programme.slug}`}
                      className="text-xs text-gold-300 underline-offset-4 hover:underline"
                    >
                      Public page
                    </Link>
                  ) : null}
                </div>
              </div>
              <p className="mt-3 text-xs text-muted">
                {programme.applicationCount} application
                {programme.applicationCount === 1 ? '' : 's'} · source verification:{' '}
                {programme.verificationStatus.replace(/_/g, ' ')}
                {programme.closesAt
                  ? ` · closes ${programme.closesAt.toISOString().slice(0, 10)}`
                  : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
