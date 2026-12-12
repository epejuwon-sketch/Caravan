import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { CandidateReviewForm } from '@/components/admin/candidate-review';
import { Badge } from '@/components/ui/badge';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getCandidate } from '@/modules/ingestion/review';
import { candidateStage, PIPELINE_STAGE_LABELS } from '@/modules/ingestion/pipeline';
import { listOpportunityFormOptions } from '@/modules/opportunities/admin-service';
import { CANDIDATE_STATUS_LABELS } from '@/modules/sources/labels';
import { getDb } from '@/server/db/client';
import { formatDate } from '@/lib/money';

export const metadata: Metadata = { title: 'Review a discovered record' };
export const dynamic = 'force-dynamic';

export default async function CandidatePage({ params }: { params: Promise<{ id: string }> }) {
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
        <Link
          href="/admin/ingestion"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to the review queue
        </Link>
      </div>
    );
  }

  const { id } = await params;
  const db = getDb();

  const [candidate, csrfToken, options] = await Promise.all([
    getCandidate(db, { actor: context.actor, candidateId: id }),
    getCsrfToken(),
    listOpportunityFormOptions(db),
  ]);

  if (!candidate) notFound();

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">
          <Link href="/admin/ingestion" className="underline-offset-4 hover:underline">
            Ingestion review
          </Link>{' '}
          / {PIPELINE_STAGE_LABELS[candidateStage(candidate.status)]}
        </p>
        <h1 className="font-display text-3xl text-cream">{candidate.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="muted">{CANDIDATE_STATUS_LABELS[candidate.status]}</Badge>
          {candidate.sourceName ? <Badge variant="muted">{candidate.sourceName}</Badge> : null}
          <span className="text-xs text-muted">Discovered {formatDate(candidate.createdAt)}</span>
        </div>
        {candidate.promotedOpportunityId ? (
          <p className="text-sm text-muted">
            Imported as{' '}
            <Link
              href={`/admin/opportunities/${candidate.promotedOpportunityId}`}
              className="text-gold-300 underline-offset-4 hover:underline"
            >
              an opportunity draft
            </Link>
            . It still needs review, verification and approval.
          </p>
        ) : null}
        {candidate.reviewNotes ? (
          <p className="text-sm text-muted">Review note: {candidate.reviewNotes}</p>
        ) : null}
      </header>

      <CandidateReviewForm
        csrfToken={csrfToken}
        candidate={candidate}
        providers={options.providers}
        categories={options.categories}
        currencies={options.currencies}
        countries={options.countries}
        defaultCountryCode={candidate.sourceCountryCode ?? 'NG'}
      />
    </div>
  );
}
