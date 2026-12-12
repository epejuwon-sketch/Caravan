import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { ButtonLink } from '@/components/ui/button-link';
import { ApplicationCard } from '@/components/workspace/panels';
import { loadViewer } from '@/modules/identity/current-user';
import { listApplications, upcomingDeadlines } from '@/modules/workspace/applications';
import { sortByDeadline, deadlineLabel, remainingLabel } from '@/modules/workspace/deadlines';
import { APPLICATION_STATUS_LABELS, APPLICATION_STATUSES } from '@/modules/workspace/status';
import type { ApplicationStatus } from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';
import { organisations as organisationsTable } from '@/server/db/schema';
import { asc, inArray } from 'drizzle-orm';
import { AuthorisationError } from '@/modules/identity/permissions';

export const metadata: Metadata = { title: 'Workspace' };
export const dynamic = 'force-dynamic';

type WorkspaceSearchParams = {
  status?: string;
  scope?: string;
};

export default async function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<WorkspaceSearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="The application workspace" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/workspace');
  }

  const params = await searchParams;
  const db = getDb();
  const now = new Date();

  const status = (APPLICATION_STATUSES as readonly string[]).includes(params.status ?? '')
    ? (params.status as ApplicationStatus)
    : 'all';

  const organisationIds = viewer.context.actor.memberships
    .filter((membership) => membership.status === 'active')
    .map((membership) => membership.organisationId);

  const organisations =
    organisationIds.length > 0
      ? await db
          .select({ id: organisationsTable.id, name: organisationsTable.name })
          .from(organisationsTable)
          .where(inArray(organisationsTable.id, organisationIds))
          .orderBy(asc(organisationsTable.name))
      : [];

  const activeScope =
    organisations.find((organisation) => organisation.id === params.scope) ?? null;

  let applications;
  let deadlines;
  try {
    [applications, deadlines] = await Promise.all([
      listApplications(db, {
        actor: viewer.context.actor,
        organisationId: activeScope?.id ?? null,
        status,
      }),
      upcomingDeadlines(db, {
        actor: viewer.context.actor,
        organisationId: activeScope?.id ?? null,
        now,
      }),
    ]);
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
    return (
      <div className="container-page py-12">
        <EmptyState
          title="You cannot view this workspace"
          description="Your role in that organisation does not include reading its applications."
          action={<ButtonLink href="/workspace">Back to my workspace</ButtonLink>}
        />
      </div>
    );
  }

  const sorted = sortByDeadline(
    applications.map((application) => ({
      ...application,
      closesAt: application.closesAt,
      status: application.status,
    })),
  );

  const counts = applications.reduce<Record<string, number>>((totals, application) => {
    totals[application.status] = (totals[application.status] ?? 0) + 1;
    return totals;
  }, {});

  const scopeLabel = activeScope ? activeScope.name : 'Your applications';

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Application workspace</p>
        <h1 className="font-display text-3xl text-cream">{scopeLabel}</h1>
        <p className="max-w-2xl text-sm text-muted">
          Track what you are preparing, what is missing, and when the funding provider closes. A
          status marked &ldquo;submitted by you&rdquo; means you recorded a submission outside
          CARAVAN; CARAVAN never submits applications.
        </p>
      </header>

      {organisations.length > 0 ? (
        <nav aria-label="Application scope" className="flex flex-wrap items-center gap-2 text-sm">
          <Link
            href="/workspace"
            className={`rounded-sm border px-3 py-1.5 ${activeScope ? 'border-line text-muted hover:border-gold-500' : 'border-gold-500 text-gold-300'}`}
          >
            Personal
          </Link>
          {organisations.map((organisation) => (
            <Link
              key={organisation.id}
              href={`/workspace?scope=${organisation.id}`}
              className={`rounded-sm border px-3 py-1.5 ${activeScope?.id === organisation.id ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
            >
              {organisation.name}
            </Link>
          ))}
        </nav>
      ) : null}

      {deadlines.length > 0 ? (
        <section className="rounded-sm border border-line bg-ink-900/60 p-5">
          <h2 className="font-display text-lg text-cream">Closing soon</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {deadlines.slice(0, 5).map((application) => (
              <li
                key={application.id}
                className="flex flex-wrap items-baseline justify-between gap-2"
              >
                <Link
                  href={`/workspace/${application.id}`}
                  className="text-cream hover:text-gold-200"
                >
                  {application.title}
                </Link>
                <span className="text-xs text-muted">
                  {remainingLabel(application.closesAt, now)} ·{' '}
                  {deadlineLabel(application.closesAt, application.deadlineTimezone)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">Filter:</span>
        <Link
          href={activeScope ? `/workspace?scope=${activeScope.id}` : '/workspace'}
          className={`rounded-sm border px-2.5 py-1 ${status === 'all' ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
        >
          All ({applications.length})
        </Link>
        {APPLICATION_STATUSES.filter((value) => counts[value]).map((value) => (
          <Link
            key={value}
            href={`/workspace?status=${value}${activeScope ? `&scope=${activeScope.id}` : ''}`}
            className={`rounded-sm border px-2.5 py-1 ${status === value ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
          >
            {APPLICATION_STATUS_LABELS[value]} ({counts[value]})
          </Link>
        ))}
      </div>

      {sorted.length === 0 ? (
        <EmptyState
          title={status === 'all' ? 'No applications yet' : 'No applications with that status'}
          description={
            status === 'all'
              ? 'Start an application from any published, verified opportunity. CARAVAN builds the checklist from that record’s stated requirements — nothing is invented.'
              : 'Try another filter, or start a new application from the catalogue.'
          }
          action={<ButtonLink href="/opportunities">Browse opportunities</ButtonLink>}
        />
      ) : (
        <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {sorted.map((application) => (
            <li key={application.id}>
              <ApplicationCard application={application} now={now} />
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted">
        Documents live in a private library, readable only by you or your organisation.{' '}
        <Link href="/workspace/documents" className="text-gold-300 hover:text-gold-200">
          Open the document library
        </Link>
      </p>
    </div>
  );
}
