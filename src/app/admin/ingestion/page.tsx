import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { RunDueSourcesForm } from '@/components/admin/run-due-sources';
import { Badge } from '@/components/ui/badge';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listCandidates, listFailedRetrievals } from '@/modules/ingestion/review';
import { candidateStage, PIPELINE_STAGE_LABELS } from '@/modules/ingestion/pipeline';
import {
  CANDIDATE_STATUS_LABELS,
  DUPLICATE_STRENGTH_LABELS,
  RETRIEVAL_OUTCOME_LABELS,
} from '@/modules/sources/labels';
import { getCsrfToken } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';
import { ingestionCandidateStatus } from '@/server/db/schema/enums';
import { formatDate } from '@/lib/money';

export const metadata: Metadata = { title: 'Ingestion review' };
export const dynamic = 'force-dynamic';

const STATUS_FILTERS = ['all', ...ingestionCandidateStatus.enumValues] as const;

export default async function IngestionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Ingestion review" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/ingestion');
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.ingestion.review')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Reviewing discovered records is limited to platform reviewers, administrators and owners.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const query = await searchParams;
  const rawStatus = typeof query.status === 'string' ? query.status : 'pending_review';
  const status = (STATUS_FILTERS as readonly string[]).includes(rawStatus)
    ? rawStatus
    : 'pending_review';
  const duplicatesOnly = query.duplicates === '1';

  const db = getDb();
  const [candidates, failures, csrfToken] = await Promise.all([
    listCandidates(db, {
      actor: context.actor,
      status:
        status === 'all'
          ? undefined
          : (status as (typeof ingestionCandidateStatus.enumValues)[number]),
      duplicatesOnly,
    }),
    listFailedRetrievals(db, { actor: context.actor, limit: 10 }),
    getCsrfToken(),
  ]);

  const canRun = canPlatform(context.user.platformRole, 'platform.ingestion.run');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Ingestion review</h1>
        <p className="max-w-2xl text-sm text-muted">
          Records discovered from sources wait here. Importing one creates an ordinary draft that
          still has to be verified and approved. Nothing on this page is public.
        </p>
      </header>

      {query.rejected === '1' ? (
        <p role="status" className="text-sm text-emerald-200">
          The record was rejected and kept for the audit trail.
        </p>
      ) : null}
      {query.merged === '1' ? (
        <p role="status" className="text-sm text-emerald-200">
          The record was merged into the existing opportunity and its history notes the merge.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((filter) => (
            <Link
              key={filter}
              href={`/admin/ingestion?status=${filter}${duplicatesOnly ? '&duplicates=1' : ''}`}
              className={`rounded-sm border px-3 py-1.5 text-xs ${
                filter === status
                  ? 'border-gold-500 text-gold-200'
                  : 'border-line text-muted hover:text-cream'
              }`}
            >
              {filter === 'all' ? 'All records' : CANDIDATE_STATUS_LABELS[filter]}
            </Link>
          ))}
          <Link
            href={`/admin/ingestion?status=${status}${duplicatesOnly ? '' : '&duplicates=1'}`}
            className={`rounded-sm border px-3 py-1.5 text-xs ${
              duplicatesOnly
                ? 'border-gold-500 text-gold-200'
                : 'border-line text-muted hover:text-cream'
            }`}
          >
            Possible duplicates only
          </Link>
        </nav>

        {canRun ? <RunDueSourcesForm csrfToken={csrfToken} /> : null}
      </div>

      {candidates.length === 0 ? (
        <div className="rounded-sm border border-line bg-ink-900/60 p-8 text-center">
          <p className="text-sm text-cream">Nothing is waiting under this filter.</p>
          <p className="mt-2 text-xs text-muted">
            Runs on{' '}
            <Link
              href="/admin/sources"
              className="text-gold-300 underline-offset-4 hover:underline"
            >
              registered sources
            </Link>{' '}
            fill this queue.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {candidates.map((candidate) => (
            <li
              key={candidate.id}
              className="rounded-sm border border-line bg-ink-900/60 p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <Link
                    href={`/admin/ingestion/${candidate.id}`}
                    className="text-base text-cream underline-offset-4 hover:underline"
                  >
                    {candidate.title}
                  </Link>
                  <p className="text-xs break-all text-muted">{candidate.sourceUrl}</p>
                  <p className="text-xs text-muted">
                    {candidate.sourceName ?? 'Source removed'}
                    {candidate.providerName ? ` · ${candidate.providerName}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="muted">
                    {PIPELINE_STAGE_LABELS[candidateStage(candidate.status)]}
                  </Badge>
                  <Badge variant={candidate.confidence === 'low' ? 'warning' : 'muted'}>
                    {candidate.confidence} confidence
                  </Badge>
                  {candidate.duplicateOfOpportunityId ? (
                    <Badge variant="warning">
                      Possible duplicate
                      {candidate.duplicateStrength
                        ? `: ${DUPLICATE_STRENGTH_LABELS[candidate.duplicateStrength]}`
                        : ''}
                    </Badge>
                  ) : null}
                </div>
              </div>

              <dl className="mt-3 grid gap-2 text-xs text-muted sm:grid-cols-3">
                <div>
                  <dt className="inline font-semibold">Amount stated: </dt>
                  <dd className="inline">{candidate.amountText ?? 'Not stated'}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold">Deadline stated: </dt>
                  <dd className="inline">{candidate.deadlineText ?? 'Not stated'}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold">Discovered: </dt>
                  <dd className="inline">{formatDate(candidate.createdAt)}</dd>
                </div>
              </dl>

              {candidate.missingFields.length > 0 ? (
                <p className="mt-2 text-xs text-amber-200">
                  Missing from the source: {candidate.missingFields.join(', ')}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-xl text-cream">Recent retrieval failures</h2>
        <p className="max-w-2xl text-sm text-muted">
          Failures are recorded against the source. A blocked retrieval means the URL broke the
          retrieval policy and was refused before any content was read.
        </p>
        {failures.length === 0 ? (
          <p className="text-sm text-muted">No failed or blocked retrieval has been recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] border-collapse text-sm">
              <caption className="sr-only">Recent retrieval failures</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs tracking-wide text-muted uppercase">
                  <th scope="col" className="py-2 pr-3">
                    Source
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Outcome
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Reason
                  </th>
                  <th scope="col" className="py-2">
                    When
                  </th>
                </tr>
              </thead>
              <tbody>
                {failures.map((failure) => (
                  <tr key={failure.id} className="border-b border-line/60 align-top">
                    <td className="py-2 pr-3">
                      <Link
                        href={`/admin/sources/${failure.sourceId}`}
                        className="text-cream underline-offset-4 hover:underline"
                      >
                        {failure.sourceName}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {RETRIEVAL_OUTCOME_LABELS[failure.outcome] ?? failure.outcome}
                    </td>
                    <td className="py-2 pr-3 text-xs text-amber-200">{failure.error ?? '—'}</td>
                    <td className="py-2 text-xs text-muted">{formatDate(failure.attemptedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
