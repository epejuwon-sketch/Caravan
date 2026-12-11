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
import { AuthorisationError, canOrganisation } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { listReviewQueue } from '@/modules/reviews/service';
import { REVIEW_STATES, REVIEW_STATE_LABELS } from '@/modules/reviews/state';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { getDb } from '@/server/db/client';
import type { ReviewState } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Review queue' };
export const dynamic = 'force-dynamic';

export default async function OrganisationReviewsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ state?: string; mine?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation reviews" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/reviews`);
  }

  const { slug } = await params;
  const query = await searchParams;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) notFound();

  const state = (REVIEW_STATES as readonly string[]).includes(query.state ?? '')
    ? (query.state as ReviewState)
    : 'all';

  let rows;
  try {
    rows = await listReviewQueue(db, {
      actor: viewer.context.actor,
      organisationId: organisation.id,
      state,
      assignedToMe: query.mine === '1' ? true : undefined,
    });
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
    return (
      <div className="container-page py-12">
        <EmptyState
          title="You cannot view this queue"
          description="Your role in this organisation does not include reading reviews."
          action={
            <ButtonLink href={`/organisations/${organisation.slug}/dashboard`}>
              Back to overview
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const canReadAll = canOrganisation(organisation.role, 'org.applications.read');
  const base = `/organisations/${organisation.slug}/reviews`;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Organisation</p>
        <h1 className="font-display text-3xl text-cream">Review queue</h1>
        <p className="max-w-2xl text-sm text-muted">
          {canReadAll
            ? 'Every application in this organisation and the state of its internal review.'
            : 'Applications assigned to you for internal review. An assignment is the only way your role can read an application.'}
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="reviews" />
      </header>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">Filter:</span>
        <Link
          href={base}
          className={`rounded-sm border px-2.5 py-1 ${state === 'all' ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
        >
          All
        </Link>
        {REVIEW_STATES.map((value) => (
          <Link
            key={value}
            href={`${base}?state=${value}`}
            className={`rounded-sm border px-2.5 py-1 ${state === value ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
          >
            {REVIEW_STATE_LABELS[value]}
          </Link>
        ))}
        {canReadAll ? (
          <Link
            href={query.mine === '1' ? base : `${base}?mine=1`}
            className={`rounded-sm border px-2.5 py-1 ${query.mine === '1' ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
          >
            Assigned to me
          </Link>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title={state === 'all' ? 'Nothing in the queue' : 'No review in that state'}
          description={
            canReadAll
              ? 'Start an internal review from any application. Assigning a reviewer creates the review record.'
              : 'An organisation administrator has not assigned you an application yet.'
          }
          action={
            <ButtonLink href={`/organisations/${organisation.slug}/applications`}>
              Applications
            </ButtonLink>
          }
        />
      ) : (
        <FormSection title="Reviews" description={`${rows.length} application(s) shown.`}>
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li
                key={row.applicationId}
                className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    href={`${base}/${row.applicationId}`}
                    className="text-cream hover:text-gold-200"
                  >
                    {row.applicationTitle}
                  </Link>
                  <p className="text-xs text-muted">
                    {row.providerName ?? 'Provider not stated'} ·{' '}
                    {row.reviewerNames.length > 0
                      ? row.reviewerNames.join(', ')
                      : 'No reviewer assigned'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {row.assignedToMe ? <Badge variant="gold">Assigned to you</Badge> : null}
                  <Badge variant="muted">{APPLICATION_STATUS_LABELS[row.applicationStatus]}</Badge>
                  <ReviewStateBadge state={row.reviewState} />
                </div>
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </div>
  );
}
