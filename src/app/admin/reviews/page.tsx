import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listReviewOversight, reviewStateCounts } from '@/modules/admin/oversight';
import {
  REVIEW_RECOMMENDATION_LABELS,
  REVIEW_STATES,
  REVIEW_STATE_LABELS,
} from '@/modules/reviews/state';
import { getDb } from '@/server/db/client';
import type { ReviewState } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Review monitoring' };
export const dynamic = 'force-dynamic';

export default async function AdminReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Platform administration" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/reviews');
  }

  if (!canPlatform(viewer.context.user.platformRole, 'platform.organisations.read')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Review monitoring is limited to platform owners and administrators.
        </p>
      </div>
    );
  }

  const { state: stateParam } = await searchParams;
  const state = (REVIEW_STATES as readonly string[]).includes(stateParam ?? '')
    ? (stateParam as ReviewState)
    : 'all';

  const db = getDb();
  const [rows, counts] = await Promise.all([
    listReviewOversight(db, { actor: viewer.context.actor, state }),
    reviewStateCounts(db, viewer.context.actor),
  ]);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Review monitoring</h1>
        <p className="max-w-2xl text-sm text-muted">
          Internal reviews across organisations, for operational monitoring. These are
          organisations’ own quality gates, not funding provider decisions, and this view never
          exposes private reviewer notes or application documents.
        </p>
      </header>

      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {REVIEW_STATES.map((value) => (
          <div key={value} className="rounded-sm border border-line bg-ink-900/60 p-5">
            <dt className="text-xs tracking-wide text-muted uppercase">
              {REVIEW_STATE_LABELS[value]}
            </dt>
            <dd className="mt-1 font-display text-3xl text-cream">{counts[value]}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">Filter:</span>
        <Link
          href="/admin/reviews"
          className={`rounded-sm border px-2.5 py-1 ${state === 'all' ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
        >
          All
        </Link>
        {REVIEW_STATES.map((value) => (
          <Link
            key={value}
            href={`/admin/reviews?state=${value}`}
            className={`rounded-sm border px-2.5 py-1 ${state === value ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
          >
            {REVIEW_STATE_LABELS[value]}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No reviews"
          description="No organisation has started a review matching this filter."
        />
      ) : (
        <FormSection title="Reviews" description={`${rows.length} review(s) shown.`}>
          <ul className="divide-y divide-line text-sm">
            {rows.map((row) => (
              <li
                key={row.reviewId}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-cream">{row.applicationTitle}</p>
                  <p className="text-xs text-muted">
                    <Link
                      href={`/admin/organisations/${row.organisationSlug}`}
                      className="hover:text-gold-300"
                    >
                      {row.organisationName}
                    </Link>
                    {row.providerName ? ` · ${row.providerName}` : ''} · {row.reviewerCount}{' '}
                    reviewer(s)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="gold">{row.stateLabel}</Badge>
                  {row.recommendation ? (
                    <Badge variant="muted">
                      {REVIEW_RECOMMENDATION_LABELS[row.recommendation]} (internal)
                    </Badge>
                  ) : null}
                  <span className="text-muted">{row.updatedAt.toISOString().slice(0, 10)}</span>
                </div>
              </li>
            ))}
          </ul>
        </FormSection>
      )}

      <ButtonLink href="/admin/organisations" variant="secondary">
        Organisation directory
      </ButtonLink>
    </div>
  );
}
