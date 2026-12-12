import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import {
  ProviderNav,
  VerificationBadge,
  programmeStatusLabel,
} from '@/components/provider/provider-nav';
import { loadProviderDashboard } from '@/modules/provider/dashboard';
import { PROVIDER_DECISION_LABELS } from '@/modules/provider/applications';
import { loadProviderPage } from '@/modules/provider/page-access';

export const metadata: Metadata = { title: 'Provider overview' };
export const dynamic = 'force-dynamic';

export default async function ProviderDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await loadProviderPage(slug);
  if (access.kind === 'unconfigured') return <ConfigurationNotice feature="Provider portal" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}`);
  if (access.kind === 'not_found') notFound();

  const dashboard = await loadProviderDashboard(access.db, {
    actor: access.actor,
    organisationSlug: slug,
  });
  if (!dashboard) notFound();

  const { context, programmes, applications, decisions } = dashboard;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{context.organisation.name}</h1>
          <VerificationBadge status={context.account.status} />
        </div>
        <p className="max-w-2xl text-sm text-muted">
          Every figure below is counted from this account’s own records. A programme is visible
          publicly only after platform staff verify its source and publish it.
        </p>
        <ProviderNav slug={slug} role={context.role} current="" />
      </header>

      {!context.verified ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-4 text-sm text-amber-100">
          <p className="font-medium">Programmes cannot be submitted yet.</p>
          <p className="mt-1 text-amber-200/80">
            {context.account.status === 'pending_review'
              ? 'Your verification claim is with platform staff.'
              : context.account.status === 'unverified'
                ? 'Submit a verification claim so staff can check the organisation.'
                : 'Verification is not current. Check the verification page for the latest decision.'}{' '}
            <Link href={`/provider/${slug}/verification`} className="underline">
              Open verification
            </Link>
          </p>
        </div>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Published programmes', value: programmes.published },
          { label: 'Awaiting platform review', value: programmes.awaitingReview },
          { label: 'Drafts', value: programmes.drafts },
          { label: 'Applications received', value: applications.total },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-line bg-white/[0.02] p-5">
            <p className="text-xs text-muted">{card.label}</p>
            <p className="mt-2 font-display text-2xl text-cream">{card.value}</p>
          </div>
        ))}
      </section>

      <FormSection
        title="Programme status"
        description="A programme moves from draft to platform review to published. Withdrawing or editing a published programme removes it from public view until it is approved again."
      >
        <dl className="grid gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['Total', programmes.total],
            ['Drafts', programmes.drafts],
            ['In review', programmes.awaitingReview],
            ['Published', programmes.published],
            ['Returned', programmes.rejected],
            ['Withdrawn', programmes.withdrawn],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-cream">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex flex-wrap gap-3">
          <ButtonLink href={`/provider/${slug}/programmes`}>Manage programmes</ButtonLink>
          <ButtonLink href={`/provider/${slug}/programmes/new`} variant="secondary">
            New programme
          </ButtonLink>
        </div>
      </FormSection>

      <FormSection
        title="Applications"
        description="Applications come from applicants who chose this programme. Your decision is recorded separately from CARAVAN’s internal review."
      >
        <dl className="grid gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['Total', applications.total],
            ['Preparing', applications.preparing],
            ['Submitted', applications.submitted],
            ['With a decision', applications.withDecision],
            ['Assigned to you', applications.assignedToMe],
            ['Unassigned', applications.unassigned],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-cream">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4">
          <ButtonLink href={`/provider/${slug}/applications`}>Open applications</ButtonLink>
        </div>
      </FormSection>

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection
          title="Recorded decisions"
          description="These are the provider’s own decisions. A decision is visible to the applicant only after it is released."
        >
          {applications.withDecision === 0 ? (
            <p className="text-sm text-muted">No decision has been recorded yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {Object.entries(decisions)
                .filter(([, count]) => count > 0)
                .map(([decision, count]) => (
                  <li key={decision} className="flex items-center justify-between">
                    <span className="text-cream">
                      {PROVIDER_DECISION_LABELS[decision as keyof typeof PROVIDER_DECISION_LABELS]}
                    </span>
                    <Badge>{count}</Badge>
                  </li>
                ))}
            </ul>
          )}
        </FormSection>

        <FormSection
          title="Upcoming deadlines"
          description="Closing dates on your published programmes."
        >
          {dashboard.upcomingDeadlines.length === 0 ? (
            <p className="text-sm text-muted">No published programme has an upcoming deadline.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {dashboard.upcomingDeadlines.map((deadline) => (
                <li key={deadline.id} className="flex items-center justify-between gap-3">
                  <Link
                    href={`/provider/${slug}/programmes/${deadline.id}`}
                    className="text-cream hover:text-gold-300"
                  >
                    {deadline.title}
                  </Link>
                  <span className="text-muted">{deadline.closesAt.toISOString().slice(0, 10)}</span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>

      <FormSection title="Recently updated programmes">
        {dashboard.recentProgrammes.length === 0 ? (
          <p className="text-sm text-muted">
            No programme yet. A draft is private until you submit it for review.
          </p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {dashboard.recentProgrammes.map((programme) => (
              <li
                key={programme.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <Link
                  href={`/provider/${slug}/programmes/${programme.id}`}
                  className="text-cream hover:text-gold-300"
                >
                  {programme.title}
                </Link>
                <span className="text-xs text-muted">
                  {programmeStatusLabel(programme.publicationStatus)} · updated{' '}
                  {programme.updatedAt.toISOString().slice(0, 10)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>
    </div>
  );
}
