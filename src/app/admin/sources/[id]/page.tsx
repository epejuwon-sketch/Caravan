import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { SourceForm } from '@/components/admin/source-form';
import { SourceRunPanel, SourceVerificationForm } from '@/components/admin/source-run-panel';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getSourceDetail, listProviderOptions } from '@/modules/sources/service';
import { listOpportunityFormOptions } from '@/modules/opportunities/admin-service';
import {
  JOB_STATUS_LABELS,
  RETRIEVAL_OUTCOME_LABELS,
  SOURCE_ACCESS_METHOD_LABELS,
  SOURCE_KIND_LABELS,
  VERIFICATION_STATUS_LABELS,
} from '@/modules/sources/labels';
import { getDb } from '@/server/db/client';
import { formatDate } from '@/lib/money';

export const metadata: Metadata = { title: 'Source' };
export const dynamic = 'force-dynamic';

export default async function SourceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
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
        <Link
          href="/admin/sources"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to sources
        </Link>
      </div>
    );
  }

  const { id } = await params;
  const query = await searchParams;
  const db = getDb();

  const [detail, csrfToken, options, providers] = await Promise.all([
    getSourceDetail(db, { actor: context.actor, sourceId: id }),
    getCsrfToken(),
    listOpportunityFormOptions(db),
    listProviderOptions(db),
  ]);

  if (!detail) notFound();

  const { source, jobs, retrievals } = detail;
  const canRun = source.accessMethod !== 'manual';

  return (
    <div className="container-page space-y-10 py-12">
      <header className="space-y-3">
        <p className="eyebrow">
          <Link href="/admin/sources" className="underline-offset-4 hover:underline">
            Sources
          </Link>{' '}
          / {SOURCE_KIND_LABELS[source.kind]}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{source.name}</h1>
          <Badge variant={source.verificationStatus === 'verified' ? 'positive' : 'muted'}>
            {VERIFICATION_STATUS_LABELS[source.verificationStatus]}
          </Badge>
          {source.isOfficial ? <Badge variant="gold">Official channel</Badge> : null}
          {!source.isActive ? <Badge variant="warning">Inactive</Badge> : null}
        </div>
        <p className="max-w-2xl text-sm break-all text-muted">
          <a
            href={source.url}
            className="text-gold-300 underline-offset-4 hover:underline"
            rel="noreferrer noopener"
            target="_blank"
          >
            {source.url}
          </a>
        </p>
        {query.created === '1' ? (
          <p role="status" className="text-sm text-emerald-200">
            Source created. Verify it before treating it as an official channel.
          </p>
        ) : null}
      </header>

      <dl className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-sm border border-line bg-ink-900/60 p-4">
          <dt className="text-xs font-semibold tracking-wide text-muted-strong">Access method</dt>
          <dd className="mt-1 text-sm text-cream">
            {SOURCE_ACCESS_METHOD_LABELS[source.accessMethod]}
          </dd>
        </div>
        <div className="rounded-sm border border-line bg-ink-900/60 p-4">
          <dt className="text-xs font-semibold tracking-wide text-muted-strong">Last success</dt>
          <dd className="mt-1 text-sm text-cream">
            {formatDate(source.lastSuccessAt) ?? 'No successful run yet'}
          </dd>
        </div>
        <div className="rounded-sm border border-line bg-ink-900/60 p-4">
          <dt className="text-xs font-semibold tracking-wide text-muted-strong">Last attempt</dt>
          <dd className="mt-1 text-sm text-cream">
            {formatDate(source.lastAttemptAt) ?? 'Never attempted'}
          </dd>
        </div>
        <div className="rounded-sm border border-line bg-ink-900/60 p-4">
          <dt className="text-xs font-semibold tracking-wide text-muted-strong">
            Minimum interval
          </dt>
          <dd className="mt-1 text-sm text-cream">{source.minIntervalMinutes} minutes</dd>
        </div>
      </dl>

      {source.lastError ? (
        <div
          role="alert"
          className="rounded-sm border border-amber-700/60 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          <p className="font-semibold">Last retrieval problem</p>
          <p className="mt-1">{source.lastError}</p>
          <p className="mt-1 text-xs">
            Recorded {formatDate(source.lastErrorAt) ?? 'recently'}. Nothing was queued for review
            from that attempt.
          </p>
        </div>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-8">
          <FormSection title="Source details">
            <SourceForm
              csrfToken={csrfToken}
              source={source}
              providers={providers}
              countries={options.countries}
            />
          </FormSection>

          <FormSection
            title="Retrieval history"
            description="Every attempt, successful or not, with what it produced. Response bodies are never stored."
          >
            {retrievals.length === 0 ? (
              <p className="text-sm text-muted">No retrieval has been attempted yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">Recent retrieval attempts</caption>
                  <thead>
                    <tr className="border-b border-line text-left text-xs tracking-wide text-muted uppercase">
                      <th scope="col" className="py-2 pr-3">
                        When
                      </th>
                      <th scope="col" className="py-2 pr-3">
                        Outcome
                      </th>
                      <th scope="col" className="py-2 pr-3">
                        HTTP
                      </th>
                      <th scope="col" className="py-2 pr-3">
                        Size
                      </th>
                      <th scope="col" className="py-2">
                        Records
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {retrievals.map((retrieval) => (
                      <tr key={retrieval.id} className="border-b border-line/60 align-top">
                        <td className="py-2 pr-3 text-xs text-muted">
                          {formatDate(retrieval.attemptedAt)}
                        </td>
                        <td className="py-2 pr-3 text-xs">
                          {RETRIEVAL_OUTCOME_LABELS[retrieval.outcome] ?? retrieval.outcome}
                          {retrieval.error ? (
                            <span className="block text-amber-200">{retrieval.error}</span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 text-xs text-muted">
                          {retrieval.httpStatus ?? '—'}
                        </td>
                        <td className="py-2 pr-3 text-xs text-muted">
                          {retrieval.bytes === null ? '—' : `${retrieval.bytes} B`}
                        </td>
                        <td className="py-2 text-xs text-muted">{retrieval.recordsFound}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </FormSection>

          <FormSection
            title="Ingestion runs"
            description="A run reads the source and writes review candidates. It never publishes."
          >
            {jobs.length === 0 ? (
              <p className="text-sm text-muted">This source has not been run yet.</p>
            ) : (
              <ul className="space-y-3">
                {jobs.map((job) => (
                  <li key={job.id} className="rounded-sm border border-line bg-ink-900/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm text-cream">
                        {JOB_STATUS_LABELS[job.status] ?? job.status}
                      </span>
                      <span className="text-xs text-muted">
                        {formatDate(job.createdAt)} · {job.trigger}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Found {job.recordsFound}, queued {job.recordsCreated}, flagged{' '}
                      {job.recordsDuplicate} possible duplicates, skipped {job.recordsSkipped}.
                    </p>
                    {job.error ? <p className="mt-1 text-xs text-amber-200">{job.error}</p> : null}
                  </li>
                ))}
              </ul>
            )}
            <div className="pt-2">
              <SourceRunPanel
                csrfToken={csrfToken}
                sourceId={source.id}
                isActive={source.isActive}
                canRun={canRun}
              />
            </div>
          </FormSection>
        </div>

        <aside className="space-y-6">
          <FormSection
            title="Verification"
            description="Verification is a staff decision about the source itself, not about any single opportunity."
          >
            {source.verifiedAt ? (
              <p className="text-xs text-muted">
                Last verified {formatDate(source.verifiedAt)}
                {source.verifiedByName ? ` by ${source.verifiedByName}` : ''}.
              </p>
            ) : (
              <p className="text-xs text-muted">This source has not been verified.</p>
            )}
            <SourceVerificationForm
              csrfToken={csrfToken}
              sourceId={source.id}
              verified={source.verificationStatus === 'verified'}
            />
          </FormSection>

          <section className="space-y-2 rounded-sm border border-line bg-ink-900/60 p-4">
            <h2 className="text-sm font-semibold text-cream">Provenance rules</h2>
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
              <li>Changing the URL clears the verification and the official designation.</li>
              <li>An official designation needs a verification in the same record.</li>
              <li>Discovered records always wait for a human before becoming drafts.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
