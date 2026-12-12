import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { getRequestMeta, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { loadOrganisationOversight } from '@/modules/admin/oversight';
import { ORGANISATION_ROLE_LABELS, organisationTypeLabel } from '@/modules/organisations/labels';
import { ReviewStateBadge } from '@/components/reviews/panels';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation oversight' };
export const dynamic = 'force-dynamic';

export default async function AdminOrganisationDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Platform administration" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/organisations');
  }

  const { slug } = await params;

  if (!canPlatform(viewer.context.user.platformRole, 'platform.organisations.read')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Organisation oversight is limited to platform owners and administrators.
        </p>
      </div>
    );
  }

  const db = getDb();
  const meta = await getRequestMeta();
  const oversight = await loadOrganisationOversight(db, {
    actor: viewer.context.actor,
    slug,
    ipHash: meta.ipHash,
  });
  if (!oversight) notFound();

  const { organisation } = oversight;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">
          <Link href="/admin/organisations" className="hover:text-gold-300">
            Organisation directory
          </Link>
        </p>
        <h1 className="font-display text-3xl text-cream">{organisation.name}</h1>
        <p className="text-sm text-muted">
          {organisationTypeLabel(organisation.type)} · {organisation.countryCode} · created{' '}
          {organisation.createdAt.toISOString().slice(0, 10)}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {organisation.verifiedAt ? (
            <Badge variant="positive">Verified</Badge>
          ) : (
            <Badge variant="muted">Not verified</Badge>
          )}
          <Badge variant="muted">Read-only oversight</Badge>
        </div>
        <p className="max-w-2xl text-xs text-muted">
          This view records an audit event. Application documents and applicant personal records are
          deliberately excluded: seeing an application summary is not permission to read its
          documents.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection title="Members" description={`${oversight.members.length} membership(s).`}>
          <ul className="divide-y divide-line text-sm">
            {oversight.members.length === 0 ? (
              <li className="py-2 text-muted">No members.</li>
            ) : (
              oversight.members.map((member) => (
                <li
                  key={member.userId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <span className="text-cream">{member.displayName}</span>
                  <span className="text-xs text-muted">
                    {ORGANISATION_ROLE_LABELS[member.role]} · {member.status}
                  </span>
                </li>
              ))
            )}
          </ul>
        </FormSection>

        <FormSection title="Workflow" description="Counts from this organisation’s records.">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Applications</dt>
              <dd className="text-cream">{oversight.applications.length}</dd>
            </div>
            {Object.entries(oversight.applicationCounts).map(([status, total]) => (
              <div key={status} className="flex justify-between gap-3">
                <dt className="text-muted">
                  {APPLICATION_STATUS_LABELS[status as keyof typeof APPLICATION_STATUS_LABELS] ??
                    status}
                </dt>
                <dd className="text-cream">{total}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-3 border-t border-line pt-2">
              <dt className="text-muted">Reviews open</dt>
              <dd className="text-cream">
                {Object.entries(oversight.reviewCounts)
                  .filter(([state]) => state !== 'completed')
                  .reduce((sum, [, total]) => sum + (total ?? 0), 0)}
              </dd>
            </div>
          </dl>
        </FormSection>
      </div>

      <FormSection
        title="Applications"
        description="Summaries only. No documents or applicant personal records."
      >
        {oversight.applications.length === 0 ? (
          <p className="text-sm text-muted">No applications.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {oversight.applications.map((application) => (
              <li
                key={application.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="text-cream">{application.title}</span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  <Badge variant="muted">{APPLICATION_STATUS_LABELS[application.status]}</Badge>
                  <ReviewStateBadge state={application.reviewState} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection
        title="Audit history"
        description="The 20 most recent events for this organisation."
      >
        {oversight.recentActivity.length === 0 ? (
          <p className="text-sm text-muted">No recorded activity.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {oversight.recentActivity.map((event) => (
              <li
                key={`${event.action}-${event.createdAt.toISOString()}`}
                className="flex flex-wrap justify-between gap-2 py-2"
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

      <ButtonLink href="/admin/reviews" variant="secondary">
        Review monitoring
      </ButtonLink>
    </div>
  );
}
