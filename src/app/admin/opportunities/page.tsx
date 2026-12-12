import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listStaffOpportunities } from '@/modules/opportunities/admin-service';
import {
  PUBLICATION_STATUS_LABELS,
  VERIFICATION_STATUS_LABELS,
  fundingTypeLabel,
} from '@/modules/opportunities/labels';
import { getDb } from '@/server/db/client';
import { publicationStatus } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Opportunity queue' };
export const dynamic = 'force-dynamic';

const STATUS_FILTERS = ['all', ...publicationStatus.enumValues] as const;

export default async function AdminOpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Opportunity administration" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/opportunities');
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.review.queue')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          The opportunity queue is limited to platform reviewers, administrators and owners.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const query = await searchParams;
  const rawStatus = typeof query.status === 'string' ? query.status : 'all';
  const status = (STATUS_FILTERS as readonly string[]).includes(rawStatus) ? rawStatus : 'all';

  const db = getDb();
  const opportunities = await listStaffOpportunities(db, {
    actor: context.actor,
    status:
      status === 'all' ? undefined : (status as (typeof publicationStatus.enumValues)[number]),
  });

  const canCreate = canPlatform(context.user.platformRole, 'platform.opportunities.create');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Opportunities</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every record moves through draft, review and publication. Nothing reaches the public
          catalogue without a verified source and an approving reviewer.
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter by status">
          <ul className="flex flex-wrap gap-2">
            {STATUS_FILTERS.map((filter) => (
              <li key={filter}>
                <Link
                  href={
                    filter === 'all'
                      ? '/admin/opportunities'
                      : `/admin/opportunities?status=${filter}`
                  }
                  aria-current={status === filter ? 'page' : undefined}
                  className={`inline-block rounded-sm border px-3 py-1.5 text-xs font-medium ${
                    status === filter
                      ? 'border-gold-500 bg-gold-500/10 text-gold-200'
                      : 'border-line text-muted-strong hover:border-gold-600 hover:text-gold-200'
                  }`}
                >
                  {filter === 'all'
                    ? 'All'
                    : PUBLICATION_STATUS_LABELS[filter as keyof typeof PUBLICATION_STATUS_LABELS]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/admin/taxonomy" variant="secondary">
            Taxonomy
          </ButtonLink>
          {canCreate ? (
            <ButtonLink href="/admin/opportunities/new">New opportunity</ButtonLink>
          ) : null}
        </div>
      </div>

      <FormSection title="Queue" description={`${opportunities.length} record(s) shown.`}>
        {opportunities.length === 0 ? (
          <p className="text-sm text-muted">
            No opportunities match this filter. Create a draft from a verified source to begin.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {opportunities.map((opportunity) => (
              <li key={opportunity.id} className="py-3">
                <Link
                  href={`/admin/opportunities/${opportunity.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 hover:text-gold-200"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-cream">{opportunity.title}</p>
                    <p className="text-xs text-muted">
                      {fundingTypeLabel(opportunity.fundingType)}
                      {opportunity.categoryName ? ` · ${opportunity.categoryName}` : ''}
                      {opportunity.providerName ? ` · ${opportunity.providerName}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={opportunity.publicationStatus === 'published' ? 'gold' : 'muted'}
                    >
                      {PUBLICATION_STATUS_LABELS[opportunity.publicationStatus]}
                    </Badge>
                    <Badge
                      variant={
                        opportunity.verificationStatus === 'verified'
                          ? 'positive'
                          : opportunity.verificationStatus === 'stale'
                            ? 'warning'
                            : 'muted'
                      }
                    >
                      {VERIFICATION_STATUS_LABELS[opportunity.verificationStatus]}
                    </Badge>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </FormSection>
    </div>
  );
}
