import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { OrganisationNav } from '@/components/reviews/org-nav';
import { listOrganisationActivity } from '@/modules/audit/organisation-activity';
import { loadViewer } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation activity' };
export const dynamic = 'force-dynamic';

export default async function OrganisationActivityPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation activity" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/activity`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) notFound();

  let events;
  try {
    events = await listOrganisationActivity(db, {
      actor: viewer.context.actor,
      organisationId: organisation.id,
    });
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
    return (
      <div className="container-page py-12">
        <EmptyState
          title="You cannot view this activity"
          description="The organisation audit trail is limited to owners and administrators."
          action={
            <ButtonLink href={`/organisations/${organisation.slug}/dashboard`}>
              Back to overview
            </ButtonLink>
          }
        />
      </div>
    );
  }

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Organisation</p>
        <h1 className="font-display text-3xl text-cream">Activity</h1>
        <p className="max-w-2xl text-sm text-muted">
          The audit trail for this organisation. Sensitive values and document contents are never
          recorded.
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="activity" />
      </header>

      {events.length === 0 ? (
        <EmptyState
          title="No recorded activity"
          description="Actions that change organisation records are recorded here."
        />
      ) : (
        <FormSection title="Audit events" description={`${events.length} most recent event(s).`}>
          <ul className="divide-y divide-line text-sm">
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap justify-between gap-2 py-3">
                <span className="text-cream">{event.action}</span>
                <span className="text-xs text-muted">
                  {event.entityType} · {event.actorName ?? 'System'} ·{' '}
                  {event.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC
                </span>
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </div>
  );
}
