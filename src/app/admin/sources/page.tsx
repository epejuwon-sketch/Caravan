import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { countSources, listSources } from '@/modules/sources/service';
import {
  SOURCE_ACCESS_METHOD_LABELS,
  SOURCE_KIND_LABELS,
  VERIFICATION_STATUS_LABELS,
} from '@/modules/sources/labels';
import { getDb } from '@/server/db/client';
import { sourceAccessMethod, verificationStatus } from '@/server/db/schema/enums';
import { formatDate } from '@/lib/money';

export const metadata: Metadata = { title: 'Sources' };
export const dynamic = 'force-dynamic';

const VERIFICATION_FILTERS = ['all', ...verificationStatus.enumValues] as const;
const METHOD_FILTERS = ['all', ...sourceAccessMethod.enumValues] as const;

export default async function AdminSourcesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Source registry" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/sources');
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.sources.manage')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          The source registry is limited to platform reviewers, administrators and owners.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const query = await searchParams;
  const rawVerification = typeof query.verification === 'string' ? query.verification : 'all';
  const verification = (VERIFICATION_FILTERS as readonly string[]).includes(rawVerification)
    ? rawVerification
    : 'all';
  const rawMethod = typeof query.method === 'string' ? query.method : 'all';
  const method = (METHOD_FILTERS as readonly string[]).includes(rawMethod) ? rawMethod : 'all';

  const db = getDb();
  const [sources, totals] = await Promise.all([
    listSources(db, {
      actor: context.actor,
      filters: {
        verification:
          verification === 'all'
            ? undefined
            : (verification as (typeof verificationStatus.enumValues)[number]),
        accessMethod:
          method === 'all' ? undefined : (method as (typeof sourceAccessMethod.enumValues)[number]),
      },
    }),
    countSources(db, { actor: context.actor }),
  ]);

  const canCreate = canPlatform(context.user.platformRole, 'platform.sources.manage');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Sources</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every opportunity must point at a source. A source is only marked official after a
          reviewer has checked that the URL belongs to the provider.
        </p>
      </header>

      <dl className="grid gap-3 sm:grid-cols-4">
        {[
          { label: 'Sources', value: totals.total },
          { label: 'Active', value: totals.active },
          { label: 'Official', value: totals.official },
          { label: 'With a recorded failure', value: totals.failing },
        ].map((stat) => (
          <div key={stat.label} className="rounded-sm border border-line bg-ink-900/60 p-4">
            <dt className="text-xs font-semibold tracking-wide text-muted-strong">{stat.label}</dt>
            <dd className="mt-1 font-display text-2xl text-cream">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter sources" className="flex flex-wrap gap-2">
          {VERIFICATION_FILTERS.map((filter) => (
            <Link
              key={filter}
              href={`/admin/sources?verification=${filter}&method=${method}`}
              className={`rounded-sm border px-3 py-1.5 text-xs ${
                filter === verification
                  ? 'border-gold-500 text-gold-200'
                  : 'border-line text-muted hover:text-cream'
              }`}
            >
              {filter === 'all' ? 'All verification states' : VERIFICATION_STATUS_LABELS[filter]}
            </Link>
          ))}
        </nav>
        {canCreate ? <ButtonLink href="/admin/sources/new">Add a source</ButtonLink> : null}
      </div>

      {sources.length === 0 ? (
        <div className="rounded-sm border border-line bg-ink-900/60 p-8 text-center">
          <p className="text-sm text-cream">No sources match this filter.</p>
          <p className="mt-2 text-xs text-muted">
            Add a provider page, feed or portal to start collecting opportunities from it.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] border-collapse text-sm">
            <caption className="sr-only">Registered sources</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs tracking-wide text-muted uppercase">
                <th scope="col" className="py-3 pr-4">
                  Source
                </th>
                <th scope="col" className="py-3 pr-4">
                  Access
                </th>
                <th scope="col" className="py-3 pr-4">
                  Verification
                </th>
                <th scope="col" className="py-3 pr-4">
                  Last run
                </th>
                <th scope="col" className="py-3">
                  State
                </th>
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <tr key={source.id} className="border-b border-line/60 align-top">
                  <td className="py-3 pr-4">
                    <Link
                      href={`/admin/sources/${source.id}`}
                      className="text-cream underline-offset-4 hover:underline"
                    >
                      {source.name}
                    </Link>
                    <p className="mt-0.5 text-xs text-muted">{SOURCE_KIND_LABELS[source.kind]}</p>
                    {source.lastError ? (
                      <p className="mt-1 max-w-xs text-xs text-amber-200">{source.lastError}</p>
                    ) : null}
                  </td>
                  <td className="py-3 pr-4 text-xs text-muted">
                    {SOURCE_ACCESS_METHOD_LABELS[source.accessMethod]}
                  </td>
                  <td className="py-3 pr-4">
                    <Badge
                      variant={source.verificationStatus === 'verified' ? 'positive' : 'muted'}
                    >
                      {VERIFICATION_STATUS_LABELS[source.verificationStatus]}
                    </Badge>
                    {source.isOfficial ? (
                      <span className="ml-2 text-xs text-gold-200">Official</span>
                    ) : null}
                  </td>
                  <td className="py-3 pr-4 text-xs text-muted">
                    {source.lastSuccessAt
                      ? formatDate(source.lastSuccessAt)
                      : source.lastAttemptAt
                        ? `Attempted ${formatDate(source.lastAttemptAt)}`
                        : 'Never run'}
                  </td>
                  <td className="py-3 text-xs">
                    {source.isActive ? (
                      <span className="text-emerald-300">Active</span>
                    ) : (
                      <span className="text-muted">Inactive</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
