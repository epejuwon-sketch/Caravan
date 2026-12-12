import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ProviderNav } from '@/components/provider/provider-nav';
import { PROVIDER_DECISION_LABELS } from '@/modules/provider/applications';
import { listProviderApplications } from '@/modules/provider/applications';
import { loadProviderPage } from '@/modules/provider/page-access';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';

export const metadata: Metadata = { title: 'Provider applications' };
export const dynamic = 'force-dynamic';

export default async function ProviderApplicationsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await loadProviderPage(slug, 'provider.applications.read');
  if (access.kind === 'unconfigured')
    return <ConfigurationNotice feature="Provider applications" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/applications`);
  if (access.kind === 'not_found') notFound();

  const rows = await listProviderApplications(access.db, {
    actor: access.actor,
    organisationSlug: slug,
  });

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <h1 className="font-display text-3xl text-cream">Applications</h1>
        <p className="max-w-2xl text-sm text-muted">
          Only applications to programmes this provider owns appear here. Applicant names are shown
          because the applicant chose to apply to this programme.
        </p>
        <ProviderNav slug={slug} role={access.context.role} current="applications" />
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title="No application yet"
          description="When an applicant applies to one of your published programmes, it appears here."
        />
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="rounded-xl border border-line bg-white/[0.02] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Link
                    href={`/provider/${slug}/applications/${row.id}`}
                    className="font-display text-lg text-cream hover:text-gold-300"
                  >
                    {row.applicantName}
                  </Link>
                  <p className="text-xs text-muted">{row.opportunityTitle}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>
                    {APPLICATION_STATUS_LABELS[
                      row.status as keyof typeof APPLICATION_STATUS_LABELS
                    ] ?? row.status}
                  </Badge>
                  {row.latestDecision ? (
                    <Badge>{PROVIDER_DECISION_LABELS[row.latestDecision]}</Badge>
                  ) : null}
                </div>
              </div>
              <p className="mt-3 text-xs text-muted">
                {row.submittedAt
                  ? `Submitted ${row.submittedAt.toISOString().slice(0, 10)}`
                  : 'Not submitted yet'}{' '}
                {row.applicantType ? ` · ${row.applicantType.replace(/_/g, ' ')}` : ''}
                {row.assignedToMe ? ' · assigned to you' : ''}
                {row.decisionReleased ? ' · decision released' : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
