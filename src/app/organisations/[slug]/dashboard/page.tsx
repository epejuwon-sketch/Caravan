import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { OrganisationNav } from '@/components/reviews/org-nav';
import { ReviewStateBadge } from '@/components/reviews/panels';
import { loadViewer } from '@/modules/identity/current-user';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { loadOrganisationDashboard } from '@/modules/reviews/dashboard';
import { deadlineLabel, remainingLabel } from '@/modules/workspace/deadlines';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation overview' };
export const dynamic = 'force-dynamic';

export default async function OrganisationDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation dashboards" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/dashboard`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) notFound();

  const now = new Date();
  const dashboard = await loadOrganisationDashboard(db, {
    actor: viewer.context.actor,
    organisationId: organisation.id,
    now,
  });
  if (!dashboard) notFound();

  const { pipeline } = dashboard;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Organisation</p>
        <h1 className="font-display text-3xl text-cream">{organisation.name}</h1>
        <p className="max-w-2xl text-sm text-muted">
          Everything here is counted from this organisation’s own records. Internal reviews are the
          organisation’s own quality gate; they are not decisions by a funding provider.
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="dashboard" />
      </header>

      {pipeline === null ? (
        <FormSection
          title="Your review assignments"
          description="Your role can read the review queue, not the organisation’s full application pipeline."
        >
          {dashboard.assignedToMe.length === 0 ? (
            <p className="text-sm text-muted">
              Nothing is assigned to you yet. An organisation administrator assigns reviewers from
              an application’s review page.
            </p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {dashboard.assignedToMe.map((row) => (
                <li
                  key={row.applicationId}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <Link
                    href={`/organisations/${organisation.slug}/reviews/${row.applicationId}`}
                    className="text-cream hover:text-gold-200"
                  >
                    {row.title}
                  </Link>
                  <span className="flex items-center gap-3 text-xs text-muted">
                    <ReviewStateBadge state={row.reviewState} />
                    {row.closesAt
                      ? `${remainingLabel(row.closesAt, now)} · ${deadlineLabel(row.closesAt, row.deadlineTimezone)}`
                      : 'No deadline stated'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      ) : (
        <>
          <section aria-labelledby="pipeline-heading" className="space-y-3">
            <h2 id="pipeline-heading" className="font-display text-xl text-cream">
              Funding pipeline
            </h2>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  label: 'Active applications',
                  value: pipeline.active,
                  hint: 'Not archived or withdrawn',
                },
                {
                  label: 'Being prepared',
                  value: pipeline.preparing,
                  hint: 'Draft, preparing or ready for review',
                },
                {
                  label: 'Awaiting internal review',
                  value: pipeline.awaitingReview,
                  hint: 'Review started but not completed',
                },
                {
                  label: 'Recorded outcomes',
                  value: pipeline.recordedOutcomes,
                  hint: 'Submission or provider outcome you recorded',
                },
              ].map((metric) => (
                <div key={metric.label} className="rounded-sm border border-line bg-ink-900/60 p-5">
                  <dt className="text-xs tracking-wide text-muted uppercase">{metric.label}</dt>
                  <dd className="mt-1 font-display text-3xl text-cream">{metric.value}</dd>
                  <p className="mt-1 text-xs text-muted">{metric.hint}</p>
                </div>
              ))}
            </dl>
          </section>

          {pipeline.total === 0 ? (
            <EmptyState
              title="No applications yet"
              description="Start an application from any published, verified opportunity. CARAVAN builds the checklist from that record’s stated requirements."
              action={<ButtonLink href="/opportunities">Browse opportunities</ButtonLink>}
            />
          ) : null}

          <div className="grid gap-6 lg:grid-cols-2">
            <FormSection
              title="Closing soon"
              description="Deadlines from this organisation’s applications."
            >
              {dashboard.deadlines.length === 0 ? (
                <p className="text-sm text-muted">
                  No deadline in the next 60 days. CARAVAN only shows deadlines the provider stated.
                </p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {dashboard.deadlines.map((row) => (
                    <li
                      key={row.applicationId}
                      className="flex flex-wrap items-baseline justify-between gap-2"
                    >
                      <Link
                        href={`/workspace/${row.applicationId}`}
                        className="text-cream hover:text-gold-200"
                      >
                        {row.title}
                      </Link>
                      <span className="text-xs text-muted">
                        {remainingLabel(row.closesAt, now)} ·{' '}
                        {deadlineLabel(row.closesAt, row.deadlineTimezone)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </FormSection>

            <FormSection
              title="Outstanding preparation tasks"
              description="Required checklist items that are not done."
            >
              {dashboard.outstandingTasks && dashboard.outstandingTasks.total > 0 ? (
                <div className="space-y-3 text-sm">
                  <p className="text-cream">
                    {dashboard.outstandingTasks.total} required task(s) outstanding.
                  </p>
                  <ul className="list-disc space-y-1 pl-5 text-muted">
                    {dashboard.outstandingTasks.items.map((item) => (
                      <li key={`${item.applicationId}-${item.title}`}>
                        <Link
                          href={`/workspace/${item.applicationId}`}
                          className="hover:text-gold-200"
                        >
                          {item.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  Nothing outstanding. Checklist items come from the opportunity’s own requirements.
                </p>
              )}
            </FormSection>

            <FormSection
              title="Organisation profile"
              description="Completeness of the profile used for eligibility matching."
            >
              {dashboard.profileCompleteness ? (
                <div className="space-y-2 text-sm">
                  <p className="text-cream">{dashboard.profileCompleteness.percent}% complete</p>
                  {dashboard.profileCompleteness.missing.length > 0 ? (
                    <p className="text-xs text-muted">
                      Missing: {dashboard.profileCompleteness.missing.join(', ')}
                    </p>
                  ) : (
                    <p className="text-xs text-muted">Every tracked field is filled in.</p>
                  )}
                  <Link
                    href={`/organisations/${organisation.slug}/profile`}
                    className="inline-block text-xs text-gold-300 underline-offset-4 hover:underline"
                  >
                    Open the organisation profile
                  </Link>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  No organisation profile yet.{' '}
                  <Link
                    href={`/organisations/${organisation.slug}/profile`}
                    className="text-gold-300 underline-offset-4 hover:underline"
                  >
                    Create one
                  </Link>{' '}
                  so eligibility matching can evaluate your organisation.
                </p>
              )}
            </FormSection>

            <FormSection
              title="Saved opportunities"
              description="Opportunities this organisation saved."
            >
              <p className="text-sm text-cream">{dashboard.savedCount ?? 0} saved</p>
              <p className="mt-1 text-xs text-muted">
                Saving a record is a bookmark. It does not create an application.
              </p>
            </FormSection>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <FormSection
              title="Recently updated"
              description="The five most recently changed applications."
            >
              {dashboard.recentlyUpdated.length === 0 ? (
                <p className="text-sm text-muted">Nothing yet.</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {dashboard.recentlyUpdated.map((row) => (
                    <li
                      key={row.applicationId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <Link
                        href={`/workspace/${row.applicationId}`}
                        className="text-cream hover:text-gold-200"
                      >
                        {row.title}
                      </Link>
                      <span className="flex items-center gap-2 text-xs text-muted">
                        <Badge variant="muted">{APPLICATION_STATUS_LABELS[row.status]}</Badge>
                        <ReviewStateBadge state={row.reviewState} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </FormSection>

            <FormSection title="Recent activity" description="From the organisation audit trail.">
              {dashboard.recentActivity.length === 0 ? (
                <p className="text-sm text-muted">No recorded activity yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {dashboard.recentActivity.map((event) => (
                    <li
                      key={`${event.action}-${event.createdAt.toISOString()}`}
                      className="flex flex-wrap justify-between gap-2"
                    >
                      <span className="text-cream">{event.action}</span>
                      <span className="text-xs text-muted">
                        {event.actorName ?? 'System'} ·{' '}
                        {event.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </FormSection>
          </div>
        </>
      )}
    </div>
  );
}
