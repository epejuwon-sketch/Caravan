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
import { AuthorisationError } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { reviewStatesFor } from '@/modules/reviews/service';
import { listApplications } from '@/modules/workspace/applications';
import { deadlineLabel, remainingLabel } from '@/modules/workspace/deadlines';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation applications' };
export const dynamic = 'force-dynamic';

export default async function OrganisationApplicationsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation applications" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/applications`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) notFound();

  const now = new Date();

  let applications;
  try {
    applications = await listApplications(db, {
      actor: viewer.context.actor,
      organisationId: organisation.id,
      includeArchived: true,
    });
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
    return (
      <div className="container-page py-12">
        <EmptyState
          title="You cannot view these applications"
          description="Your role in this organisation does not include reading its applications. Ask an administrator for the reviewer role to see assignments."
          action={
            <ButtonLink href={`/organisations/${organisation.slug}/dashboard`}>
              Back to overview
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const states = await reviewStatesFor(
    db,
    applications.map((application) => application.id),
  );

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Organisation</p>
        <h1 className="font-display text-3xl text-cream">Applications</h1>
        <p className="max-w-2xl text-sm text-muted">
          The organisation’s application pipeline. “Application status” is your own record of what
          happened with the provider. “Internal review” is the organisation’s own quality gate and
          never changes the application status.
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="applications" />
      </header>

      {applications.length === 0 ? (
        <EmptyState
          title="No applications yet"
          description="Applications started against this organisation will appear here."
          action={<ButtonLink href="/opportunities">Browse opportunities</ButtonLink>}
        />
      ) : (
        <FormSection
          title="All applications"
          description={`${applications.length} application(s), including archived records.`}
        >
          <ul className="divide-y divide-line">
            {applications.map((application) => (
              <li
                key={application.id}
                className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    href={`/workspace/${application.id}`}
                    className="text-cream hover:text-gold-200"
                  >
                    {application.title}
                  </Link>
                  <p className="text-xs text-muted">
                    {application.providerName ?? 'Provider not stated'}
                    {application.closesAt
                      ? ` · ${remainingLabel(application.closesAt, now)} · ${deadlineLabel(application.closesAt, application.deadlineTimezone)}`
                      : ' · No deadline stated'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="muted">{APPLICATION_STATUS_LABELS[application.status]}</Badge>
                  <ReviewStateBadge state={states.get(application.id) ?? null} />
                  <Link
                    href={`/organisations/${organisation.slug}/reviews/${application.id}`}
                    className="rounded-sm border border-line px-2.5 py-1 text-muted hover:border-gold-500 hover:text-gold-300"
                  >
                    Open review
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </div>
  );
}
